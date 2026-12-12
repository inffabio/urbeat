namespace Urbeat.Application.DTOs;

/// <summary>Resultado do pedido do lojista para escolher o dia de vencimento.</summary>
public enum SellerDueDayUpdateOutcome
{
    Updated = 1,
    SubscriptionNotFound = 2,
    PaymentInProgress = 3,
    InvalidDueDay = 4
}

/// <summary>
/// Efeito da troca do dia de vencimento. Uma cobrança futura em aberto acompanha
/// o novo dia; uma cobrança já vencida permanece onde está.
/// </summary>
public sealed class SellerSubscriptionDueDayUpdateResultDto
{
    public SellerDueDayUpdateOutcome Outcome { get; init; }

    public int PreferredDueDay { get; init; }

    /// <summary>Cobrança em aberto deslocada para o novo dia, quando houve deslocamento.</summary>
    public Guid? MovedChargeId { get; init; }

    public DateTime? PreviousDueDateUtc { get; init; }

    /// <summary>Vencimento vigente após a troca (o mesmo da cobrança quando ela não se move).</summary>
    public DateTime? DueDateUtc { get; init; }

    public bool ChargeMoved => MovedChargeId is not null;
}
