namespace Urbeat.Application.DTOs;

/// <summary>Corpo do PUT do dia de vencimento preferencial da assinatura do lojista.</summary>
public sealed class UpdateSellerSubscriptionDueDayRequestDto
{
    /// <summary>Dia do mês desejado, de 1 a 28 (29 a 31 não existem em todo mês).</summary>
    public int PreferredDueDay { get; init; }
}
