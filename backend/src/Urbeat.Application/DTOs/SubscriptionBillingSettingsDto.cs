using System.Text.Json.Serialization;
using Urbeat.Domain.Entities;

namespace Urbeat.Application.DTOs;

/// <summary>
/// Parâmetros globais da régua de cobrança da assinatura, lidos e gravados pelo
/// cartão "Parâmetros de Cobrança e Tolerância" da tela de Planos.
/// </summary>
public sealed record SubscriptionBillingSettingsDto
{
    /// <summary>Dias antes do vencimento em que o lojista recebe aviso (1 a 365).</summary>
    public IReadOnlyList<int> WarningDays { get; init; } = [];

    /// <summary>Dias de tolerância após o vencimento antes de bloquear a loja.</summary>
    public int GraceDays { get; init; }

    /// <summary>Canal padrão dos avisos, serializado pelo nome ("InApp", "Email" ou "Both").</summary>
    [JsonConverter(typeof(JsonStringEnumConverter<NotificationChannel>))]
    public NotificationChannel DefaultChannel { get; init; }
}
