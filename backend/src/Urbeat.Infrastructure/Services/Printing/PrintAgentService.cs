using Microsoft.EntityFrameworkCore;
using Urbeat.Application.DTOs;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services.Printing;

/// <summary>
/// Pairing and job hand-off for the Android print agent.
///
/// The agreement with the app is deliberately small: it pairs once with a short code, then polls a
/// single endpoint for the next job, prints exactly the bytes it receives and acknowledges them with
/// the claim token it was given. All ordering, leasing and channel isolation stays on the server, so
/// a buggy or offline phone can delay tickets but can never duplicate a browser-printed one.
/// </summary>
public sealed class PrintAgentService : IPrintAgentService
{
    private static readonly TimeSpan PairingCodeLifetime = TimeSpan.FromMinutes(10);

    // Long enough to open the socket and write a receipt, short enough that a phone that died
    // mid-claim stops holding the ticket. An expired lease is released back to Pending, never to
    // Ambiguous: the server has no evidence bytes reached the printer.
    private static readonly TimeSpan ClaimLease = TimeSpan.FromMinutes(3);

    private static readonly TimeSpan OnlineWindow = TimeSpan.FromMinutes(2);

    private const int MaxPairingCodeAttempts = 5;
    private const int MaxAttentionJobs = 50;
    private const string DefaultDeviceName = "Celular da loja";
    private const string ExpiredClaimMessage = "A reserva venceu antes da confirmação do celular.";
    private const string RenderFailedMessage = "Não foi possível montar o cupom desta venda.";

    private readonly ApplicationDbContext _dbContext;
    private readonly ITokenHasher _tokenHasher;
    private readonly TimeProvider _timeProvider;

    public PrintAgentService(
        ApplicationDbContext dbContext,
        ITokenHasher tokenHasher,
        TimeProvider timeProvider)
    {
        _dbContext = dbContext;
        _tokenHasher = tokenHasher;
        _timeProvider = timeProvider;
    }

    // ---- Seller (dashboard) -------------------------------------------------------------------

    public async Task<PrintAgentPairingCodeResponseDto?> CreatePairingCodeAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default)
    {
        var storeId = await FindStoreIdAsync(sellerUserId, cancellationToken);
        if (storeId is null) return null;

        // Two taps on "gerar codigo" must leave exactly one valid code: the pair that is read off
        // the dashboard is the one the phone will redeem, and a second live code widens the window
        // without anyone seeing it. The advisory lock serialises the invalidation and the insert.
        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            await AcquireLockAsync($"print-agent-pair-code:{storeId.Value}", cancellationToken);
        }

        var result = await CreatePairingCodeCoreAsync(sellerUserId, storeId.Value, cancellationToken);

        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return result;
    }

    private async Task<PrintAgentPairingCodeResponseDto> CreatePairingCodeCoreAsync(
        Guid sellerUserId,
        Guid storeId,
        CancellationToken cancellationToken)
    {
        var now = _timeProvider.GetUtcNow().UtcDateTime;

        // A new code supersedes the previous one. The seller reads only the newest code off the
        // dashboard, so leaving older ones alive would only widen the window they are useful in.
        var outstanding = await _dbContext.PrintAgentPairingCodes
            .Where(code => code.StoreId == storeId && code.ConsumedAtUtc == null && code.ExpiresAtUtc > now)
            .ToListAsync(cancellationToken);

        foreach (var code in outstanding)
        {
            code.ConsumedAtUtc = now;
            code.MarkAsUpdated();
        }

        string rawCode;
        string codeHash;
        for (var attempt = 0; ; attempt++)
        {
            rawCode = PrintAgentSecrets.NewPairingCode();
            codeHash = _tokenHasher.Hash(rawCode);

            if (!await _dbContext.PrintAgentPairingCodes.AnyAsync(
                    code => code.CodeHash == codeHash, cancellationToken))
            {
                break;
            }

            // 32^6 codes; a collision on five consecutive draws means the generator is broken.
            if (attempt == MaxPairingCodeAttempts - 1)
            {
                throw new InvalidOperationException("Could not allocate a unique print-agent pairing code.");
            }
        }

        var entity = new PrintAgentPairingCode
        {
            StoreId = storeId,
            SellerUserId = sellerUserId,
            CodeHash = codeHash,
            ExpiresAtUtc = now.Add(PairingCodeLifetime)
        };

        _dbContext.PrintAgentPairingCodes.Add(entity);
        await _dbContext.SaveChangesAsync(cancellationToken);

        return new PrintAgentPairingCodeResponseDto
        {
            Code = rawCode,
            ExpiresAtUtc = entity.ExpiresAtUtc
        };
    }

    public async Task<PrintAgentStatusResponseDto?> GetStatusAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default)
    {
        var storeId = await FindStoreIdAsync(sellerUserId, cancellationToken);
        if (storeId is null) return null;

        var device = await _dbContext.PrintAgentDevices
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.StoreId == storeId, cancellationToken);

        return BuildStatus(device);
    }

    public async Task<bool> UnpairAsync(Guid sellerUserId, CancellationToken cancellationToken = default)
    {
        var storeId = await FindStoreIdAsync(sellerUserId, cancellationToken);
        if (storeId is null) return false;

        var now = _timeProvider.GetUtcNow().UtcDateTime;
        var device = await _dbContext.PrintAgentDevices
            .SingleOrDefaultAsync(candidate => candidate.StoreId == storeId, cancellationToken);

        if (device is null)
        {
            return true;
        }

        device.RevokedAtUtc ??= now;
        device.MarkAsUpdated();

        // Jobs the revoked phone still held would otherwise sit Claimed until the lease ran out with
        // nobody allowed to ack them. Release them so a replacement device prints them immediately.
        var held = await _dbContext.OrderPrintJobs
            .Where(job => job.StoreId == storeId
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                && job.Status == OrderPrintJobStatus.Claimed
                && job.ClaimedByDeviceId == device.Id)
            .ToListAsync(cancellationToken);

        foreach (var job in held)
        {
            ReleaseClaim(job, ExpiredClaimMessage, now);
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return true;
    }

    public async Task<PrintAgentAttentionResponseDto?> ListAttentionJobsAsync(
        Guid sellerUserId,
        CancellationToken cancellationToken = default)
    {
        var storeId = await FindStoreIdAsync(sellerUserId, cancellationToken);
        if (storeId is null) return null;

        // A reprint the device confirmed means the ticket did reach paper after all — but only while
        // it is still the newest attempt. When a later reprint was tried after it and failed, the
        // customer still has no ticket, so the order comes back to the list. The failed rows stay as
        // history either way.
        var reprintedOrderIds = _dbContext.OrderPrintJobs
            .AsNoTracking()
            .Where(rep => rep.StoreId == storeId.Value
                && rep.IsReprint
                && rep.Status == OrderPrintJobStatus.Completed
                && !_dbContext.OrderPrintJobs.Any(later => later.StoreId == storeId.Value
                    && later.OrderId == rep.OrderId
                    && later.IsReprint
                    && later.Cursor > rep.Cursor))
            .Select(rep => rep.OrderId);

        var rows = await _dbContext.OrderPrintJobs
            .AsNoTracking()
            .Where(job => job.StoreId == storeId.Value
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                && (job.Status == OrderPrintJobStatus.Failed || job.Status == OrderPrintJobStatus.Ambiguous)
                && !reprintedOrderIds.Contains(job.OrderId))
            .OrderByDescending(job => job.UpdatedAtUtc ?? job.AcceptedAtUtc)
            .ThenByDescending(job => job.Cursor)
            .Take(MaxAttentionJobs)
            .ToListAsync(cancellationToken);

        return new PrintAgentAttentionResponseDto
        {
            Items = rows.Select(job => new PrintAgentAttentionJobDto
            {
                Cursor = job.Cursor,
                OrderId = job.OrderId,
                OrderCode = job.Code,
                Status = job.Status == OrderPrintJobStatus.Ambiguous ? "ambiguous" : "failed",
                AttemptCount = job.AttemptCount,
                LastError = job.LastError,
                AcceptedAtUtc = job.AcceptedAtUtc,
                UpdatedAtUtc = job.UpdatedAtUtc
            }).ToList()
        };
    }

    public async Task<PrintAgentReprintResult> ReprintAsync(
        Guid sellerUserId,
        long cursor,
        CancellationToken cancellationToken = default)
    {
        var storeId = await FindStoreIdAsync(sellerUserId, cancellationToken);
        if (storeId is null)
        {
            return NotFoundReprint();
        }

        // The order is what must not be duplicated on paper, and the source row never changes hands,
        // so its order can be read before the lock and every lock can be keyed on it.
        var orderId = await _dbContext.OrderPrintJobs
            .AsNoTracking()
            .Where(job => job.Cursor == cursor
                && job.StoreId == storeId.Value
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent)
            .Select(job => (Guid?)job.OrderId)
            .SingleOrDefaultAsync(cancellationToken);

        if (orderId is null)
        {
            return NotFoundReprint();
        }

        // Every reprint of the same order is serialized. Without it two taps — or two dashboard tabs,
        // or two replicas — all see "no copy queued yet" and insert one each. The transaction also
        // keeps the "already printed" check and the insert in one step.
        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync(cancellationToken)
            : null;

        if (transaction is not null)
        {
            await AcquireLockAsync($"print-agent-reprint:{orderId.Value}", cancellationToken);
        }

        var result = await ReprintCoreAsync(sellerUserId, storeId.Value, orderId.Value, cursor, cancellationToken);

        if (transaction is not null)
        {
            await transaction.CommitAsync(cancellationToken);
        }

        return result;
    }

    private async Task<PrintAgentReprintResult> ReprintCoreAsync(
        Guid sellerUserId,
        Guid storeId,
        Guid orderId,
        long cursor,
        CancellationToken cancellationToken)
    {
        // Only a job the device could not print can be reprinted. A Pending/Claimed one is already on
        // its way, and a Completed one was printed once on purpose.
        var source = await _dbContext.OrderPrintJobs
            .AsNoTracking()
            .SingleOrDefaultAsync(job => job.Cursor == cursor
                && job.StoreId == storeId
                && job.OrderId == orderId
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                && (job.Status == OrderPrintJobStatus.Failed || job.Status == OrderPrintJobStatus.Ambiguous),
                cancellationToken);

        if (source is null)
        {
            return NotFoundReprint();
        }

        var reprints = await _dbContext.OrderPrintJobs
            .AsNoTracking()
            .Where(job => job.StoreId == storeId && job.OrderId == orderId && job.IsReprint)
            .OrderByDescending(job => job.Cursor)
            .Select(job => new { job.Cursor, job.Status })
            .ToListAsync(cancellationToken);

        // The newest reprint was confirmed by the device, so the ticket is on the counter: queuing
        // another copy would hand the customer exactly the duplicate the reprint was meant to avoid.
        // This has to be enforced here, not only in the dashboard — its list can be stale.
        if (reprints.Count > 0 && reprints[0].Status == OrderPrintJobStatus.Completed)
        {
            return new PrintAgentReprintResult { Outcome = PrintAgentReprintOutcome.AlreadyPrinted };
        }

        // A double tap must not queue two tickets: if a reprint of this order is still waiting for
        // the device, that is the one the seller gets.
        var waiting = reprints.FirstOrDefault(job =>
            job.Status == OrderPrintJobStatus.Pending || job.Status == OrderPrintJobStatus.Claimed);

        if (waiting is not null)
        {
            return new PrintAgentReprintResult
            {
                Outcome = PrintAgentReprintOutcome.Queued,
                Cursor = waiting.Cursor
            };
        }

        var order = await _dbContext.Orders
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.Id == source.OrderId, cancellationToken);

        if (order is null)
        {
            return NotFoundReprint();
        }

        var config = await _dbContext.StorePrinterConfigs
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.StoreId == storeId, cancellationToken);

        if (config is null)
        {
            return new PrintAgentReprintResult { Outcome = PrintAgentReprintOutcome.PrinterNotConfigured };
        }

        var now = _timeProvider.GetUtcNow().UtcDateTime;
        var reprint = new OrderPrintJob
        {
            OrderId = source.OrderId,
            StoreId = storeId,
            SellerUserId = sellerUserId,
            Code = source.Code,
            AcceptanceSequence = source.AcceptanceSequence,
            AcceptedAtUtc = now,
            Status = OrderPrintJobStatus.Pending,
            DeliveryChannel = PrintDeliveryChannel.ServerAgent,
            IsReprint = true
        };

        // Rendered from the settings in force now, not from the failed job's frozen snapshot: the
        // usual reason to reprint is that the seller just fixed the printer address.
        await PrintJobPayloadFactory.TryAttachPayloadAsync(
            _dbContext,
            reprint,
            order,
            config,
            cancellationToken);

        await _dbContext.OrderPrintJobs.AddAsync(reprint, cancellationToken);
        await _dbContext.SaveChangesAsync(cancellationToken);

        return new PrintAgentReprintResult
        {
            Outcome = PrintAgentReprintOutcome.Queued,
            Cursor = reprint.Cursor
        };
    }

    /// <summary>
    /// Serialises a read-then-write for one namespaced key across every WebApi process. The lock is
    /// transaction-scoped, so a commit or rollback releases it and a crashed request cannot wedge it.
    /// Postgres-only; the InMemory provider used by tests has no transaction to hold it.
    /// </summary>
    private async Task AcquireLockAsync(string key, CancellationToken cancellationToken)
    {
        await _dbContext.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT pg_advisory_xact_lock(hashtext({key}))",
            cancellationToken);
    }

    private static PrintAgentReprintResult NotFoundReprint() =>
        new() { Outcome = PrintAgentReprintOutcome.NotFound };

    // ---- Device (Android app) -----------------------------------------------------------------

    public async Task<PrintAgentPairResponseDto?> PairAsync(
        PrintAgentPairRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var codeHash = _tokenHasher.Hash(request.Code.Trim().ToUpperInvariant());
        var now = _timeProvider.GetUtcNow().UtcDateTime;

        Guid storeId;
        if (_dbContext.Database.IsRelational())
        {
            var candidate = await _dbContext.PrintAgentPairingCodes
                .AsNoTracking()
                .Where(code => code.CodeHash == codeHash
                    && code.ConsumedAtUtc == null
                    && code.ExpiresAtUtc > now)
                .Select(code => new { code.Id, code.StoreId })
                .SingleOrDefaultAsync(cancellationToken);

            if (candidate is null) return null;

            // Single-use under concurrency: only the statement that flips ConsumedAtUtc from NULL
            // wins, so two phones redeeming the same code cannot both pair.
            var consumed = await _dbContext.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE "PrintAgentPairingCodes"
                SET "ConsumedAtUtc" = {now}, "UpdatedAtUtc" = {now}
                WHERE "Id" = {candidate.Id}
                  AND "ConsumedAtUtc" IS NULL
                  AND "ExpiresAtUtc" > {now}
                """, cancellationToken);

            if (consumed != 1) return null;

            storeId = candidate.StoreId;
        }
        else
        {
            // The integration harness uses the EF InMemory provider, which has no row locks; it is a
            // single process, so the tracked update is equivalent.
            var code = await _dbContext.PrintAgentPairingCodes
                .SingleOrDefaultAsync(candidate => candidate.CodeHash == codeHash
                    && candidate.ConsumedAtUtc == null
                    && candidate.ExpiresAtUtc > now, cancellationToken);

            if (code is null) return null;

            code.ConsumedAtUtc = now;
            code.MarkAsUpdated();
            storeId = code.StoreId;
        }

        var token = PrintAgentSecrets.NewDeviceToken();

        // One agent per store: pairing a second phone replaces the row and rotates its token, so the
        // previous phone stops authenticating on its next request.
        var device = await _dbContext.PrintAgentDevices
            .SingleOrDefaultAsync(candidate => candidate.StoreId == storeId, cancellationToken);

        if (device is null)
        {
            device = new PrintAgentDevice { StoreId = storeId };
            _dbContext.PrintAgentDevices.Add(device);
        }
        else
        {
            device.MarkAsUpdated();
        }

        device.Name = NormalizeDeviceName(request.DeviceName);
        device.TokenHash = _tokenHasher.Hash(token);
        device.Platform = Normalize(request.Platform, 30);
        device.AppVersion = Normalize(request.AppVersion, 40);
        device.LastSeenAtUtc = now;
        device.RevokedAtUtc = null;

        // Whatever the replaced phone was holding can no longer be acked: its token stopped working.
        // Release the leases so the new device prints those tickets on its first poll instead of
        // waiting out the claim window.
        var held = await _dbContext.OrderPrintJobs
            .Where(job => job.StoreId == storeId
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                && job.Status == OrderPrintJobStatus.Claimed)
            .ToListAsync(cancellationToken);

        foreach (var job in held)
        {
            ReleaseClaim(job, ExpiredClaimMessage, now);
        }

        await _dbContext.SaveChangesAsync(cancellationToken);

        // The transport decides which permission the phone must hold before it can print with the
        // panel closed; pairing is the last moment a human is looking at the phone.
        var connectionType = await _dbContext.StorePrinterConfigs
            .AsNoTracking()
            .Where(config => config.StoreId == storeId)
            .Select(config => config.ConnectionType)
            .FirstOrDefaultAsync(cancellationToken);

        return new PrintAgentPairResponseDto
        {
            Token = token,
            DeviceId = device.Id,
            StoreId = device.StoreId,
            DeviceName = device.Name,
            ConnectionType = connectionType
        };
    }

    public async Task<PrintAgentClaimedJobDto?> ClaimNextJobAsync(
        Guid deviceId,
        Guid storeId,
        CancellationToken cancellationToken = default)
    {
        var now = _timeProvider.GetUtcNow().UtcDateTime;

        var device = await _dbContext.PrintAgentDevices
            .SingleOrDefaultAsync(candidate => candidate.Id == deviceId
                && candidate.StoreId == storeId
                && candidate.RevokedAtUtc == null, cancellationToken);

        if (device is null) return null;

        device.LastSeenAtUtc = now;
        device.MarkAsUpdated();

        await ReleaseExpiredClaimsAsync(storeId, now, cancellationToken);

        var claimToken = PrintAgentSecrets.NewDeviceToken();
        var claimedUntil = now.Add(ClaimLease);

        OrderPrintJob? job;
        if (_dbContext.Database.IsRelational())
        {
            // FOR UPDATE SKIP LOCKED is what makes two phones (or a retried request racing its own
            // timeout) claim different jobs instead of the same one.
            var claimedCursors = await _dbContext.Database
                .SqlQuery<long>($"""
                    UPDATE "OrderPrintJobs" AS j
                    SET "Status" = {(int)OrderPrintJobStatus.Claimed},
                        "ClaimedByDeviceId" = {deviceId},
                        "ClaimToken" = {claimToken},
                        "ClaimedUntilUtc" = {claimedUntil},
                        "AttemptCount" = j."AttemptCount" + 1,
                        "LastAttemptAtUtc" = {now},
                        "UpdatedAtUtc" = {now}
                    WHERE j."Cursor" = (
                        SELECT c."Cursor"
                        FROM "OrderPrintJobs" AS c
                        WHERE c."StoreId" = {storeId}
                          AND c."DeliveryChannel" = {(int)PrintDeliveryChannel.ServerAgent}
                          AND c."Status" = {(int)OrderPrintJobStatus.Pending}
                        ORDER BY c."Cursor"
                        FOR UPDATE SKIP LOCKED
                        LIMIT 1
                    )
                    RETURNING j."Cursor" AS "Value"
                    """)
                .ToListAsync(cancellationToken);

            var cursor = claimedCursors.Count == 1 ? claimedCursors[0] : 0;
            job = cursor == 0
                ? null
                : await _dbContext.OrderPrintJobs.FirstOrDefaultAsync(row => row.Cursor == cursor, cancellationToken);
        }
        else
        {
            job = await _dbContext.OrderPrintJobs
                .Where(row => row.StoreId == storeId
                    && row.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                    && row.Status == OrderPrintJobStatus.Pending)
                .OrderBy(row => row.Cursor)
                .FirstOrDefaultAsync(cancellationToken);

            if (job is not null)
            {
                job.Status = OrderPrintJobStatus.Claimed;
                job.ClaimedByDeviceId = deviceId;
                job.ClaimToken = claimToken;
                job.ClaimedUntilUtc = claimedUntil;
                job.AttemptCount += 1;
                job.LastAttemptAtUtc = now;
                job.UpdatedAtUtc = now;
            }
        }

        if (job is null)
        {
            await _dbContext.SaveChangesAsync(cancellationToken);
            return null;
        }

        // A job stored without bytes (acceptance could not render it) is rendered now, once. The
        // result is persisted so a retry re-sends exactly these bytes.
        if (job.Payload is null && !await TryRenderPayloadAsync(job, cancellationToken))
        {
            // The device never got the job, so there is nothing for it to ack. This is a terminal
            // failure, not a lease expiry: returning it to Pending would make every poll re-claim
            // and re-render it, bumping AttemptCount on the phone's 5 s cadence. The seller
            // reprints instead, which creates a fresh job.
            FailJob(job, RenderFailedMessage, now);
            await _dbContext.SaveChangesAsync(cancellationToken);
            return null;
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return ToClaimedJobDto(job);
    }

    public async Task<PrintAgentAckResult> AcknowledgeAsync(
        Guid deviceId,
        Guid storeId,
        long cursor,
        PrintAgentAckRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var job = await _dbContext.OrderPrintJobs
            .SingleOrDefaultAsync(candidate => candidate.Cursor == cursor
                && candidate.StoreId == storeId
                && candidate.DeliveryChannel == PrintDeliveryChannel.ServerAgent, cancellationToken);

        if (job is null)
        {
            return new PrintAgentAckResult { Outcome = PrintAgentAckOutcome.NotFound };
        }

        var now = _timeProvider.GetUtcNow().UtcDateTime;

        // An ack that arrives twice (the network dropped the first response) must not turn a settled
        // job into an error: the recorded outcome is final for all three, and the retry is answered
        // with it. Only `completed` used to be idempotent, which made the phone report a lost lease
        // after a `failed` ack whose response was lost — the server had already recorded it.
        if (job.Status is OrderPrintJobStatus.Completed
            or OrderPrintJobStatus.Failed
            or OrderPrintJobStatus.Ambiguous)
        {
            return new PrintAgentAckResult
            {
                Outcome = PrintAgentAckOutcome.Accepted,
                Status = TerminalStatusName(job.Status)
            };
        }

        if (job.Status != OrderPrintJobStatus.Claimed
            || job.ClaimedByDeviceId != deviceId
            || !string.Equals(job.ClaimToken, request.ClaimToken, StringComparison.Ordinal))
        {
            return new PrintAgentAckResult { Outcome = PrintAgentAckOutcome.StaleClaim };
        }

        job.LastOperationKey = Normalize(request.OperationKey, 320);
        job.LastAttemptAtUtc ??= now;
        job.UpdatedAtUtc = now;

        if (request.Outcome == "completed")
        {
            job.Status = OrderPrintJobStatus.Completed;
            job.CompletedAtUtc = now;
            job.LastError = null;
        }
        else if (request.Outcome == "ambiguous")
        {
            // The app could not tell whether the printer accepted the bytes. Never auto-retry:
            // the seller decides whether to print again.
            job.Status = OrderPrintJobStatus.Ambiguous;
            job.LastError = Normalize(request.Message, 500) ?? "Situação da impressão desconhecida.";
        }
        else
        {
            // Terminal failure (printer offline, paper out). The seller fixes it and reprints.
            job.Status = OrderPrintJobStatus.Failed;
            job.LastError = Normalize(request.Message, 500) ?? "A impressora não aceitou o cupom.";
        }

        // The lease is over either way; a cleared device id means a late duplicate ack from the same
        // phone is answered by the Completed branch above, not treated as a stale claim.
        job.ClaimedByDeviceId = null;
        job.ClaimToken = null;
        job.ClaimedUntilUtc = null;

        await _dbContext.SaveChangesAsync(cancellationToken);

        return new PrintAgentAckResult
        {
            Outcome = PrintAgentAckOutcome.Accepted,
            Status = request.Outcome
        };
    }

    public async Task<bool> HeartbeatAsync(
        Guid deviceId,
        Guid storeId,
        PrintAgentHeartbeatRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var device = await _dbContext.PrintAgentDevices
            .SingleOrDefaultAsync(candidate => candidate.Id == deviceId
                && candidate.StoreId == storeId
                && candidate.RevokedAtUtc == null, cancellationToken);

        if (device is null) return false;

        device.LastSeenAtUtc = _timeProvider.GetUtcNow().UtcDateTime;
        device.AppVersion = Normalize(request.AppVersion, 40) ?? device.AppVersion;
        device.MarkAsUpdated();

        await _dbContext.SaveChangesAsync(cancellationToken);
        return true;
    }

    // ---- Helpers ------------------------------------------------------------------------------

    private Task<Guid?> FindStoreIdAsync(Guid sellerUserId, CancellationToken cancellationToken) =>
        _dbContext.Stores
            .AsNoTracking()
            .Where(store => store.OwnerUserId == sellerUserId)
            // One store per seller is the current invariant; ordering keeps the lookup deterministic
            // the day a seller owns more than one, instead of returning whichever row the planner
            // happens to read first.
            .OrderBy(store => store.Id)
            .Select(store => (Guid?)store.Id)
            .FirstOrDefaultAsync(cancellationToken);

    /// <summary>
    /// Returns leases past their deadline to Pending before a new claim. The server has no evidence
    /// the printer wrote anything, so this is a retry, not an ambiguous outcome — Ambiguous is only
    /// ever declared by an explicit ack from the device.
    /// </summary>
    private async Task ReleaseExpiredClaimsAsync(
        Guid storeId,
        DateTime now,
        CancellationToken cancellationToken)
    {
        if (_dbContext.Database.IsRelational())
        {
            await _dbContext.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE "OrderPrintJobs"
                SET "Status" = {(int)OrderPrintJobStatus.Pending},
                    "ClaimedByDeviceId" = NULL,
                    "ClaimToken" = NULL,
                    "ClaimedUntilUtc" = NULL,
                    "LastError" = {ExpiredClaimMessage},
                    "UpdatedAtUtc" = {now}
                WHERE "StoreId" = {storeId}
                  AND "DeliveryChannel" = {(int)PrintDeliveryChannel.ServerAgent}
                  AND "Status" = {(int)OrderPrintJobStatus.Claimed}
                  AND "ClaimedUntilUtc" IS NOT NULL
                  AND "ClaimedUntilUtc" <= {now}
                """, cancellationToken);
            return;
        }

        var expired = await _dbContext.OrderPrintJobs
            .Where(job => job.StoreId == storeId
                && job.DeliveryChannel == PrintDeliveryChannel.ServerAgent
                && job.Status == OrderPrintJobStatus.Claimed
                && job.ClaimedUntilUtc != null
                && job.ClaimedUntilUtc <= now)
            .ToListAsync(cancellationToken);

        foreach (var job in expired)
        {
            ReleaseClaim(job, ExpiredClaimMessage, now);
        }

        if (expired.Count > 0)
        {
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
    }

    /// <summary>The wire name of a settled status, matching the outcomes the ack endpoint takes.</summary>
    private static string TerminalStatusName(OrderPrintJobStatus status) => status switch
    {
        OrderPrintJobStatus.Completed => "completed",
        OrderPrintJobStatus.Ambiguous => "ambiguous",
        _ => "failed"
    };

    private static void ReleaseClaim(OrderPrintJob job, string message, DateTime now)
    {
        job.Status = OrderPrintJobStatus.Pending;
        job.ClaimedByDeviceId = null;
        job.ClaimToken = null;
        job.ClaimedUntilUtc = null;
        job.LastError = message;
        job.UpdatedAtUtc = now;
    }

    /// <summary>
    /// Records a failure the server itself observed before handing the job over. Nothing was printed,
    /// so it is not Ambiguous, but it must not return to Pending either: no device ever saw it, and a
    /// retry would only repeat whatever just failed.
    /// </summary>
    private static void FailJob(OrderPrintJob job, string message, DateTime now)
    {
        job.Status = OrderPrintJobStatus.Failed;
        job.ClaimedByDeviceId = null;
        job.ClaimToken = null;
        job.ClaimedUntilUtc = null;
        job.LastError = message;
        job.UpdatedAtUtc = now;
    }

    private async Task<bool> TryRenderPayloadAsync(OrderPrintJob job, CancellationToken cancellationToken)
    {
        var order = await _dbContext.Orders
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.Id == job.OrderId, cancellationToken);

        if (order is null) return false;

        var config = await _dbContext.StorePrinterConfigs
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.StoreId == job.StoreId, cancellationToken);

        if (config is null) return false;

        return await PrintJobPayloadFactory.TryAttachPayloadAsync(
            _dbContext, job, order, config, cancellationToken);
    }

    private PrintAgentStatusResponseDto BuildStatus(PrintAgentDevice? device)
    {
        if (device is null || device.RevokedAtUtc is not null)
        {
            return new PrintAgentStatusResponseDto { Paired = false };
        }

        return new PrintAgentStatusResponseDto
        {
            Paired = true,
            DeviceName = device.Name,
            Platform = device.Platform,
            AppVersion = device.AppVersion,
            LastSeenAtUtc = device.LastSeenAtUtc,
            IsOnline = device.LastSeenAtUtc is not null
                && device.LastSeenAtUtc >= _timeProvider.GetUtcNow().UtcDateTime.Subtract(OnlineWindow)
        };
    }

    private PrintAgentClaimedJobDto ToClaimedJobDto(OrderPrintJob job) => new()
    {
        Cursor = job.Cursor,
        OrderId = job.OrderId,
        OrderCode = job.Code,
        AcceptanceSequence = job.AcceptanceSequence,
        AttemptCount = job.AttemptCount,
        ClaimToken = job.ClaimToken ?? string.Empty,
        ClaimedUntilUtc = job.ClaimedUntilUtc ?? _timeProvider.GetUtcNow().UtcDateTime,
        PayloadBase64 = job.Payload is null ? string.Empty : Convert.ToBase64String(job.Payload),
        PayloadSha256 = job.PayloadSha256 ?? string.Empty,
        TargetSnapshotJson = job.TargetSnapshotJson
    };

    private static string NormalizeDeviceName(string? name)
    {
        var trimmed = Normalize(name, 120);
        return trimmed ?? DefaultDeviceName;
    }

    private static string? Normalize(string? value, int maxLength)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;

        var trimmed = value.Trim();
        return trimmed.Length <= maxLength ? trimmed : trimmed[..maxLength];
    }
}
