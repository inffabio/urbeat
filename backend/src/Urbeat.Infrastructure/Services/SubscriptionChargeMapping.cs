using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Domain.Services;

namespace Urbeat.Infrastructure.Services;

/// <summary>
/// Traduz a cobrança persistida para o contrato da tela. A regra de "pagável"
/// mora aqui para que a resposta síncrona, o polling e o DTO da assinatura
/// nunca discordem sobre quando um novo pagamento pode ser criado.
/// </summary>
internal static class SubscriptionChargeMapping
{
    public static CurrentSubscriptionChargeDto ToDto(SellerSubscriptionCharge charge, DateTime nowUtc)
    {
        var dueDateLocal = SaoPauloCalendar.GetLocalDate(charge.DueDateUtc);

        return new CurrentSubscriptionChargeDto
        {
            ChargeId = charge.Id,
            PlanName = charge.PlanNameSnapshot,
            Amount = charge.Amount,
            BillingPeriod = charge.BillingPeriod,
            Status = charge.Status,
            StatusLabel = BuildStatusLabel(charge, nowUtc),
            DueDateUtc = charge.DueDateUtc,
            BillingPeriodStartUtc = charge.BillingPeriodStartUtc,
            BillingPeriodEndUtc = charge.BillingPeriodEndUtc,
            DueDateLabel = dueDateLocal.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture),
            IsPayable = IsPayable(charge, nowUtc),
            GatewayPaymentId = charge.GatewayPaymentId,
            GatewayPaymentMethodId = charge.GatewayPaymentMethodId,
            GatewayPaymentTypeId = charge.GatewayPaymentTypeId,
            GatewayStatus = charge.GatewayStatus,
            GatewayStatusDetail = charge.GatewayStatusDetail,
            QrCode = charge.QrCode,
            QrCodeBase64 = charge.QrCodeBase64,
            TicketUrl = charge.TicketUrl,
            PaymentExpiresAtUtc = charge.PaymentExpiresAtUtc,
            PaidAtUtc = charge.PaidAtUtc,
            IsSandbox = charge.IsSandbox
        };
    }

    /// <summary>
    /// Uma cobrança aceita novo pagamento enquanto não estiver paga, cancelada, nem tiver um
    /// pagamento vivo aguardando confirmação. Só um PIX com expiração registrada e já vencida
    /// libera nova tentativa; cartão em análise (sem expiração) não, porque o Mercado Pago ainda
    /// pode aprovar o pagamento e a cobrança seria duplicada.
    /// </summary>
    public static bool IsPayable(SellerSubscriptionCharge charge, DateTime nowUtc)
    {
        if (charge.Status is SellerSubscriptionChargeStatus.Paid or SellerSubscriptionChargeStatus.Cancelled)
        {
            return false;
        }

        if (charge.Status == SellerSubscriptionChargeStatus.Pending)
        {
            return charge.PaymentExpiresAtUtc is not null && charge.PaymentExpiresAtUtc <= nowUtc;
        }

        return true;
    }

    public static string BuildStatusLabel(SellerSubscriptionCharge charge, DateTime nowUtc)
    {
        var isExpiredPayment = charge.Status == SellerSubscriptionChargeStatus.Pending
            && charge.PaymentExpiresAtUtc is not null
            && charge.PaymentExpiresAtUtc <= nowUtc;

        // "Vencida" é um estado de dia local de São Paulo: no fim da tarde do próprio
        // dia do vencimento a cobrança ainda não está atrasada.
        var isDueDatePast = SaoPauloCalendar.GetLocalDate(charge.DueDateUtc) < SaoPauloCalendar.GetLocalDate(nowUtc);

        return charge.Status switch
        {
            SellerSubscriptionChargeStatus.Paid => "Pago",
            SellerSubscriptionChargeStatus.Pending when isExpiredPayment => "Pagamento expirado",
            SellerSubscriptionChargeStatus.Pending => IsPix(charge)
                ? "PIX aguardando pagamento"
                : "Pagamento em análise",
            SellerSubscriptionChargeStatus.Failed => isDueDatePast
                ? "Pagamento recusado e cobrança vencida"
                : "Pagamento recusado",
            SellerSubscriptionChargeStatus.Cancelled => "Cobrança cancelada",
            _ => isDueDatePast
                ? "Cobrança vencida"
                : "Aguardando pagamento"
        };
    }

    public static bool IsPix(SellerSubscriptionCharge charge) =>
        string.Equals(charge.GatewayPaymentMethodId, "pix", StringComparison.OrdinalIgnoreCase)
        || string.Equals(charge.GatewayPaymentTypeId, "bank_transfer", StringComparison.OrdinalIgnoreCase);
}
