using Urbeat.Application.DTOs;

namespace Urbeat.Application.Interfaces;

/// <summary>
/// Comunicados manuais da plataforma para os lojistas. Cada destinatário recebe um
/// <c>SellerInboxItem</c> (canal sininho/ambos) e, quando o canal inclui e-mail, uma entrega
/// assíncrona pela fila de comunicações.
/// </summary>
public interface IPlatformAnnouncementService
{
    /// <summary>
    /// Persiste a campanha e entrega para todos os destinatários do público escolhido.
    /// Retorna <see langword="null"/> quando o lojista alvo não existe.
    /// </summary>
    Task<PlatformAnnouncementResponseDto?> CreateAsync(
        Guid actorUserId,
        CreatePlatformAnnouncementRequest request,
        CancellationToken cancellationToken = default);

    /// <summary>
    /// Reentrega uma campanha existente. É idempotente: itens já criados não são duplicados
    /// (a chave de ocorrência é única) e e-mails já enviados não são reenviados.
    /// Retorna quantos lojistas a campanha alcança.
    /// </summary>
    Task<int> DispatchAsync(Guid announcementId, CancellationToken cancellationToken = default);

    /// <summary>Histórico de comunicados, do mais recente para o mais antigo.</summary>
    Task<IReadOnlyList<PlatformAnnouncementResponseDto>> ListAsync(CancellationToken cancellationToken = default);
}
