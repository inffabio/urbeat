using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.IntegrationTests.Infrastructure;

namespace Urbeat.IntegrationTests.Api;

/// <summary>
/// End-to-end contract of the Android print agent: the seller issues a code, the phone pairs, claims
/// the bytes of a server-agent job, acknowledges the outcome, and stops working the moment the seller
/// unpairs it. The browser queue must stay completely separate from that channel.
/// </summary>
public sealed class PrintAgentFlowTests : IClassFixture<TestWebApplicationFactory>
{
    private const string Password = "SenhaForte123";

    private readonly TestWebApplicationFactory _factory;

    public PrintAgentFlowTests(TestWebApplicationFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task UnpairedStore_ShouldReportNotPaired_AndIssueACode()
    {
        var (client, _, _) = await CreateAuthenticatedSellerAsync();

        var status = await client.GetAsync("/api/seller/printing/agent/status");
        status.StatusCode.Should().Be(HttpStatusCode.OK);
        var statusBody = await status.Content.ReadFromJsonAsync<JsonElement>();
        statusBody.GetProperty("paired").GetBoolean().Should().BeFalse();

        var code = await client.PostAsync("/api/seller/printing/agent/pairing-code", null);
        code.StatusCode.Should().Be(HttpStatusCode.OK);
        var codeBody = await code.Content.ReadFromJsonAsync<JsonElement>();
        codeBody.GetProperty("code").GetString().Should().MatchRegex("^[A-HJ-NP-Z2-9]{6}$");
        codeBody.GetProperty("expiresAtUtc").GetDateTime().Should().BeAfter(DateTime.UtcNow);
    }

    [Fact]
    public async Task PairingCode_ShouldBeSingleUse_AndBindTheDeviceToTheStore()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var code = await IssuePairingCodeAsync(client);

        var pair = await PairAsync(code, "Celular da cozinha");
        pair.StatusCode.Should().Be(HttpStatusCode.OK);

        var pairBody = await pair.Content.ReadFromJsonAsync<PrintAgentPairResponseDto>();
        pairBody!.Token.Should().HaveLength(43);
        pairBody.StoreId.Should().Be(storeId);
        pairBody.DeviceName.Should().Be("Celular da cozinha");

        // The same code cannot pair a second phone: it was consumed by the first request.
        var reuse = await PairAsync(code, "Outro celular");
        reuse.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var status = await client.GetAsync("/api/seller/printing/agent/status");
        var statusBody = await status.Content.ReadFromJsonAsync<JsonElement>();
        statusBody.GetProperty("paired").GetBoolean().Should().BeTrue();
        statusBody.GetProperty("deviceName").GetString().Should().Be("Celular da cozinha");
        statusBody.GetProperty("isOnline").GetBoolean().Should().BeTrue();

        // The code is redeemed with dashes/space by a human; the server normalises the case.
        var lowercaseCode = await IssuePairingCodeAsync(client);
        var lowercasePair = await PairAsync(lowercaseCode.ToLowerInvariant(), "Celular da sala");
        lowercasePair.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task IssuingANewCode_ShouldInvalidateThePreviousOne()
    {
        var (client, _, _) = await CreateAuthenticatedSellerAsync();
        var first = await IssuePairingCodeAsync(client);
        var second = await IssuePairingCodeAsync(client);

        var stale = await PairAsync(first, "Celular antigo");
        stale.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var current = await PairAsync(second, "Celular novo");
        current.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task PairingWithAnUnknownCode_ShouldFailWithoutRevealingWhy()
    {
        var response = await PairAsync("ZZZZZZ", "Celular");

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("detail").GetString().Should().Be("Código inválido ou expirado. Gere um novo código no painel.");
    }

    [Fact]
    public async Task Claim_ShouldHandOverTheServerAgentJobOnlyOnce_AndIgnoreTheBrowserQueue()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular da cozinha");

        var bytes = new byte[] { 0x1B, 0x40, 0x41, 0x0A };
        var jobCursor = await InsertPrintJobAsync(storeId, sellerUserId, bytes, PrintDeliveryChannel.ServerAgent);
        await InsertPrintJobAsync(storeId, sellerUserId, bytes, PrintDeliveryChannel.Browser);

        var claim = await agent.PostAsync("/api/print-agent/jobs/next", null);
        claim.StatusCode.Should().Be(HttpStatusCode.OK);

        var job = await claim.Content.ReadFromJsonAsync<PrintAgentClaimedJobDto>();
        job!.Cursor.Should().Be(jobCursor);
        job.PayloadBase64.Should().Be(Convert.ToBase64String(bytes));
        job.PayloadSha256.Should().Be(Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant());
        job.ClaimToken.Should().NotBeNullOrWhiteSpace();
        job.ClaimedUntilUtc.Should().BeAfter(DateTime.UtcNow);
        job.AttemptCount.Should().Be(1);

        // Exactly one job was available to this channel; the browser job is not the agent's to take.
        var second = await agent.PostAsync("/api/print-agent/jobs/next", null);
        second.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Ack_ShouldCompleteTheJob_AndBeIdempotent()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);

        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "completed",
            OperationKey = "op-1"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());

        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Completed);

        // The network may drop the first response; the retry must not turn a printed ticket into an error.
        var duplicate = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "failed",
            Message = "retry after lost response"
        });
        duplicate.StatusCode.Should().Be(HttpStatusCode.OK);
        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Completed);
    }

    [Fact]
    public async Task FailedAck_ShouldAlsoBeIdempotent_SoALostResponseDoesNotBecomeAPrintError()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);

        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "failed",
            Message = "Impressora desligada"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());

        // The phone resends because the first response was lost. The recorded outcome is final, so
        // the retry is answered with it instead of a 409 that the phone would report as a lost lease.
        var duplicate = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "failed",
            Message = "Impressora desligada"
        });
        duplicate.StatusCode.Should().Be(HttpStatusCode.OK);
        (await duplicate.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString()
            .Should().Be("failed");
        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Failed);
    }

    [Fact]
    public async Task Pairing_ShouldReportTheStoreTransport_SoThePhoneKnowsToAskForBluetooth()
    {
        var (client, storeId, _) = await CreateAuthenticatedSellerAsync();
        await SeedPrinterConfigAsync(storeId, "android-bluetooth");

        var code = await IssuePairingCodeAsync(client);
        var pair = await PairAsync(code, "Celular do balcao");
        pair.StatusCode.Should().Be(HttpStatusCode.OK, await pair.Content.ReadAsStringAsync());

        // The phone asks for BLUETOOTH_CONNECT only when this says Bluetooth, and it has to ask
        // while the seller is still on the pairing screen: the agent prints with the panel closed.
        (await pair.Content.ReadFromJsonAsync<PrintAgentPairResponseDto>())!.ConnectionType
            .Should().Be("android-bluetooth");
    }

    [Fact]
    public async Task PairingWithoutAPrinter_ShouldReportNoTransport()
    {
        var (client, _, _) = await CreateAuthenticatedSellerAsync();

        var code = await IssuePairingCodeAsync(client);
        var pair = await PairAsync(code, "Celular de reserva");
        pair.StatusCode.Should().Be(HttpStatusCode.OK, await pair.Content.ReadAsStringAsync());

        // The seller can pair before configuring a printer; with no row there is no transport to ask about.
        (await pair.Content.ReadFromJsonAsync<PrintAgentPairResponseDto>())!.ConnectionType.Should().BeNull();
    }

    [Fact]
    public async Task AmbiguousAck_ShouldAlsoBeIdempotent()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);

        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "ambiguous",
            Message = "A impressao parou no meio"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());

        // This is the outcome most likely to be resent: the service retries an interrupted print as
        // ambiguous. The retry must echo the settled status, not report a lost lease to the phone.
        var duplicate = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "ambiguous",
            Message = "A impressao parou no meio"
        });
        duplicate.StatusCode.Should().Be(HttpStatusCode.OK);
        (await duplicate.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString()
            .Should().Be("ambiguous");
        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Ambiguous);
    }

    [Fact]
    public async Task AckWithAStaleClaimToken_ShouldBeRejected()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);

        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = "not-the-claim-token",
            Outcome = "completed"
        });

        ack.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Claimed);
    }

    [Fact]
    public async Task ExpiredLease_ShouldReturnTheJobToPending_SoItCanBeClaimedAgain()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        var cursor = await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var first = await ClaimAsync(agent);
        first.Cursor.Should().Be(cursor);

        await ExpireLeaseAsync(storeId, cursor);

        // The next poll releases the dead lease and re-hands the same job, with a fresh claim token.
        var second = await ClaimAsync(agent);
        second.Cursor.Should().Be(cursor);
        second.ClaimToken.Should().NotBe(first.ClaimToken);
        second.AttemptCount.Should().Be(2);
    }

    [Fact]
    public async Task Unpair_ShouldRevokeTheToken_AndReleaseTheJobsThePhoneHeld()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);

        var unpair = await client.DeleteAsync("/api/seller/printing/agent");
        unpair.StatusCode.Should().Be(HttpStatusCode.NoContent);

        // The held job is back in the queue immediately, not after the lease would have expired.
        (await ReadJobStatusAsync(storeId, job.Cursor)).Should().Be(OrderPrintJobStatus.Pending);

        // And the old token no longer authenticates at all.
        var claim = await agent.PostAsync("/api/print-agent/jobs/next", null);
        claim.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var status = await client.GetAsync("/api/seller/printing/agent/status");
        (await status.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("paired").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task AgentToken_ShouldNotSatisfySellerEndpoints_AndSellerJwtShouldNotSatisfyTheAgent()
    {
        var (client, _, _) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");

        var asSeller = await agent.GetAsync("/api/seller/printing/agent/status");
        asSeller.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var asAgent = await client.PostAsync("/api/print-agent/jobs/next", null);
        asAgent.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Heartbeat_ShouldKeepTheDeviceOnline()
    {
        var (client, _, _) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");

        var heartbeat = await agent.PostAsJsonAsync(
            "/api/print-agent/heartbeat", new PrintAgentHeartbeatRequestDto { AppVersion = "9.9.9" });
        heartbeat.StatusCode.Should().Be(HttpStatusCode.NoContent);

        var status = await client.GetAsync("/api/seller/printing/agent/status");
        var body = await status.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("appVersion").GetString().Should().Be("9.9.9");
        body.GetProperty("isOnline").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task JobThatCannotBeRendered_ShouldFailOnTheFirstClaim_InsteadOfLooping()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");

        // No payload and no StorePrinterConfig: the claim-time render cannot succeed.
        var cursor = await InsertPrintJobAsync(
            storeId, sellerUserId, payload: null, PrintDeliveryChannel.ServerAgent);

        (await agent.PostAsync("/api/print-agent/jobs/next", null)).StatusCode
            .Should().Be(HttpStatusCode.NoContent);

        // Terminal on the first attempt: the phone polls every few seconds, and a job that bounced
        // back to Pending would be re-claimed and re-rendered on every one of those polls.
        (await ReadJobStatusAsync(storeId, cursor)).Should().Be(OrderPrintJobStatus.Failed);

        (await agent.PostAsync("/api/print-agent/jobs/next", null)).StatusCode
            .Should().Be(HttpStatusCode.NoContent);
        (await ReadJobStatusAsync(storeId, cursor)).Should().Be(OrderPrintJobStatus.Failed);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var job = await db.OrderPrintJobs.AsNoTracking().SingleAsync(row => row.Cursor == cursor);
        job.AttemptCount.Should().Be(1);
        job.ClaimedByDeviceId.Should().BeNull();
        job.ClaimToken.Should().BeNull();
        job.LastError.Should().NotBeNullOrWhiteSpace();

        var listed = await client.GetAsync("/api/seller/printing/agent/jobs");
        listed.StatusCode.Should().Be(HttpStatusCode.OK);
        var listedBody = await listed.Content.ReadFromJsonAsync<JsonElement>();
        var item = listedBody.GetProperty("items").EnumerateArray()
            .Single(entry => entry.GetProperty("cursor").GetInt64() == cursor);
        item.GetProperty("status").GetString().Should().Be("failed");
    }

    [Fact]
    public async Task FailedJob_ShouldBeReprintableAsANewPendingJob_AndOnlyOnce()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await SeedPrinterConfigAsync(storeId);

        var sourceCursor = await InsertPrintJobAsync(
            storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);
        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "failed",
            Message = "Sem papel na impressora"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());
        (await ReadJobStatusAsync(storeId, sourceCursor)).Should().Be(OrderPrintJobStatus.Failed);

        // The agent never reclaims a failed job, so the seller must be able to see and reprint it.
        var listed = await client.GetAsync("/api/seller/printing/agent/jobs");
        var listedBody = await listed.Content.ReadFromJsonAsync<JsonElement>();
        listedBody.GetProperty("items").EnumerateArray()
            .Should().Contain(entry => entry.GetProperty("cursor").GetInt64() == sourceCursor
                && entry.GetProperty("status").GetString() == "failed"
                && entry.GetProperty("lastError").GetString() == "Sem papel na impressora");

        var reprint = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        reprint.StatusCode.Should().Be(HttpStatusCode.OK, await reprint.Content.ReadAsStringAsync());
        var reprintCursor = (await reprint.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("cursor").GetInt64();
        reprintCursor.Should().NotBe(sourceCursor);

        var queued = await ReadJobAsync(storeId, reprintCursor);
        queued.Status.Should().Be(OrderPrintJobStatus.Pending);
        queued.IsReprint.Should().BeTrue();
        queued.Payload.Should().NotBeNull("the reprint is rendered from the settings in force now");
        queued.OrderId.Should().Be(job.OrderId);

        // A double tap must not put two copies of the same ticket on the counter.
        var doubleTap = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        doubleTap.StatusCode.Should().Be(HttpStatusCode.OK);
        (await doubleTap.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("cursor").GetInt64()
            .Should().Be(reprintCursor);

        // The source job stays as history; the device prints the new one.
        (await ReadJobStatusAsync(storeId, sourceCursor)).Should().Be(OrderPrintJobStatus.Failed);
        (await ClaimAsync(agent)).Cursor.Should().Be(reprintCursor);

        // Only failed/ambiguous tickets can be reprinted.
        var stillPending = await InsertPrintJobAsync(
            storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);
        (await client.PostAsync($"/api/seller/printing/agent/jobs/{stillPending}/reprint", null)).StatusCode
            .Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task ReprintWithoutAPrinterConfiguration_ShouldBeRejected()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        var cursor = await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var job = await ClaimAsync(agent);
        await agent.PostAsJsonAsync($"/api/print-agent/jobs/{job.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = job.ClaimToken,
            Outcome = "ambiguous"
        });

        var reprint = await client.PostAsync($"/api/seller/printing/agent/jobs/{cursor}/reprint", null);
        reprint.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task TicketThatTheReprintPrinted_ShouldLeaveTheAttentionList()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await SeedPrinterConfigAsync(storeId);

        var sourceCursor = await InsertPrintJobAsync(
            storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var failed = await ClaimAsync(agent);
        await agent.PostAsJsonAsync($"/api/print-agent/jobs/{failed.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = failed.ClaimToken,
            Outcome = "failed",
            Message = "Impressora desligada"
        });

        var reprint = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        reprint.StatusCode.Should().Be(HttpStatusCode.OK, await reprint.Content.ReadAsStringAsync());
        var reprintCursor = (await reprint.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("cursor").GetInt64();

        // Still listed while the reprint has not printed: the ticket on the counter is missing.
        (await AttentionCursorsAsync(client)).Should().Contain(sourceCursor);

        var queued = await ClaimAsync(agent);
        queued.Cursor.Should().Be(reprintCursor);
        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{queued.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = queued.ClaimToken,
            Outcome = "completed"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());

        // The customer now has the ticket, so the old failure is history and not something to reprint
        // again — a second copy would be a duplicate on the counter.
        (await AttentionCursorsAsync(client)).Should().NotContain(sourceCursor);
        (await ReadJobStatusAsync(storeId, sourceCursor)).Should().Be(OrderPrintJobStatus.Failed);
    }

    [Fact]
    public async Task ReprintAfterTheCopyPrinted_ShouldBeRefused()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await SeedPrinterConfigAsync(storeId);

        var sourceCursor = await InsertPrintJobAsync(
            storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var failed = await ClaimAsync(agent);
        await agent.PostAsJsonAsync($"/api/print-agent/jobs/{failed.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = failed.ClaimToken,
            Outcome = "failed",
            Message = "Impressora desligada"
        });

        var reprint = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        reprint.StatusCode.Should().Be(HttpStatusCode.OK, await reprint.Content.ReadAsStringAsync());

        var queued = await ClaimAsync(agent);
        var ack = await agent.PostAsJsonAsync($"/api/print-agent/jobs/{queued.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = queued.ClaimToken,
            Outcome = "completed"
        });
        ack.StatusCode.Should().Be(HttpStatusCode.OK, await ack.Content.ReadAsStringAsync());

        // The ticket is on the counter. A dashboard still showing the old failure — a list that was
        // not reloaded, or a second tab — must not be able to put a duplicate there.
        var again = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        again.StatusCode.Should().Be(HttpStatusCode.Conflict, await again.Content.ReadAsStringAsync());
        (await again.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detail").GetString()
            .Should().Contain("já foi impresso");

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var reprintCount = await db.OrderPrintJobs
            .CountAsync(job => job.OrderId == queued.OrderId && job.IsReprint);
        reprintCount.Should().Be(1);
    }

    [Fact]
    public async Task ReprintThatFailedAgain_ShouldPutTheTicketBackOnTheAttentionList()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var agent = await PairAgentAsync(client, "Celular");
        await SeedPrinterConfigAsync(storeId);

        var sourceCursor = await InsertPrintJobAsync(
            storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var failed = await ClaimAsync(agent);
        await agent.PostAsJsonAsync($"/api/print-agent/jobs/{failed.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = failed.ClaimToken,
            Outcome = "failed",
            Message = "Impressora desligada"
        });

        var reprint = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        reprint.StatusCode.Should().Be(HttpStatusCode.OK, await reprint.Content.ReadAsStringAsync());

        var claimed = await ClaimAsync(agent);
        await agent.PostAsJsonAsync($"/api/print-agent/jobs/{claimed.Cursor}/ack", new PrintAgentAckRequestDto
        {
            ClaimToken = claimed.ClaimToken,
            Outcome = "failed",
            Message = "Sem papel na reimpressao"
        });

        // The newest reprint failed, so the customer still has no ticket: the source failure is not
        // history to hide, and the seller can ask for another copy.
        (await AttentionCursorsAsync(client)).Should().Contain(sourceCursor);

        var third = await client.PostAsync($"/api/seller/printing/agent/jobs/{sourceCursor}/reprint", null);
        third.StatusCode.Should().Be(HttpStatusCode.OK, await third.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task PairingASecondPhone_ShouldReleaseTheJobsTheFirstOneHeld()
    {
        var (client, storeId, sellerUserId) = await CreateAuthenticatedSellerAsync();
        var first = await PairAgentAsync(client, "Celular antigo");
        var cursor = await InsertPrintJobAsync(storeId, sellerUserId, [0x1B, 0x40], PrintDeliveryChannel.ServerAgent);

        var held = await ClaimAsync(first);
        held.Cursor.Should().Be(cursor);

        // The replaced phone's token stops working, so its lease could never be acked; the new phone
        // must get the ticket on its first poll instead of waiting the claim window out.
        var second = await PairAgentAsync(client, "Celular novo");
        (await ReadJobStatusAsync(storeId, cursor)).Should().Be(OrderPrintJobStatus.Pending);

        var reclaimed = await ClaimAsync(second);
        reclaimed.Cursor.Should().Be(cursor);
        reclaimed.ClaimToken.Should().NotBe(held.ClaimToken);
    }

    // ---- Helpers ------------------------------------------------------------------------------

    private async Task<(HttpClient Client, Guid StoreId, Guid SellerUserId)> CreateAuthenticatedSellerAsync()
    {
        var email = $"seller.print-agent.{Guid.NewGuid():N}@urbeat.local";
        var client = _factory.CreateClient(new() { AllowAutoRedirect = false });

        await _factory.RegisterSellerAsync(client, email, Password, "Lojista Agente");

        var login = await client.PostAsJsonAsync("/api/auth/login/seller", new LoginRequestDto
        {
            Email = email,
            Password = Password,
        });
        login.StatusCode.Should().Be(HttpStatusCode.OK);

        var token = (await login.Content.ReadFromJsonAsync<AuthTokenResponseDto>())!.AccessToken;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var store = await client.PostAsJsonAsync("/api/stores", new CreateStoreRequestDto
        {
            Name = $"Loja Agente {Guid.NewGuid():N}",
            Slug = $"loja-agente-{Guid.NewGuid():N}",
            PhoneNumber = "11982221111",
            CuisineType = "Pizza",
            MaxDeliveryRadiusKm = 5,
        });
        store.StatusCode.Should().Be(HttpStatusCode.Created, await store.Content.ReadAsStringAsync());

        var created = (await store.Content.ReadFromJsonAsync<StoreResponseDto>())!;
        return (client, created.Id, created.OwnerUserId);
    }

    private static async Task<string> IssuePairingCodeAsync(HttpClient sellerClient)
    {
        var response = await sellerClient.PostAsync("/api/seller/printing/agent/pairing-code", null);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString()!;
    }

    private async Task<HttpResponseMessage> PairAsync(string code, string deviceName) =>
        await _factory.CreateClient().PostAsJsonAsync("/api/print-agent/pair", new PrintAgentPairRequestDto
        {
            Code = code,
            DeviceName = deviceName,
            Platform = "android",
            AppVersion = "1.0.0"
        });

    private async Task<HttpClient> PairAgentAsync(HttpClient sellerClient, string deviceName)
    {
        var code = await IssuePairingCodeAsync(sellerClient);
        var pair = await PairAsync(code, deviceName);
        pair.StatusCode.Should().Be(HttpStatusCode.OK, await pair.Content.ReadAsStringAsync());

        var body = await pair.Content.ReadFromJsonAsync<PrintAgentPairResponseDto>();
        var agent = _factory.CreateClient();
        agent.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", body!.Token);
        return agent;
    }

    private async Task<long> InsertPrintJobAsync(
        Guid storeId,
        Guid sellerUserId,
        byte[]? payload,
        PrintDeliveryChannel channel)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

        var order = new Order
        {
            Code = $"URB-{Guid.NewGuid():N}"[..12],
            CustomerUserId = Guid.NewGuid(),
            StoreId = storeId,
            Status = OrderStatus.Preparing,
        };
        db.Orders.Add(order);

        var job = new OrderPrintJob
        {
            OrderId = order.Id,
            StoreId = storeId,
            SellerUserId = sellerUserId,
            Code = order.Code,
            AcceptanceSequence = 1,
            AcceptedAtUtc = DateTime.UtcNow,
            DeliveryChannel = channel,
            Payload = payload,
            PayloadSha256 = payload is null ? null : Convert.ToHexString(SHA256.HashData(payload)).ToLowerInvariant(),
            TargetSnapshotJson = payload is null ? null : "{\"transport\":\"tcp\"}"
        };
        db.OrderPrintJobs.Add(job);
        await db.SaveChangesAsync();

        return job.Cursor;
    }

    private async Task SeedPrinterConfigAsync(Guid storeId, string connectionType = "wifi")
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();

        var preset = new PrinterPreset
        {
            Name = "Preset do teste",
            Manufacturer = "Generic",
            ConnectionType = connectionType,
            PaperWidth = "58mm",
            CommandSet = "escpos",
            AdapterId = "generic-wifi",
            Description = "Preset criado pelo teste de agente."
        };
        db.PrinterPresets.Add(preset);

        db.StorePrinterConfigs.Add(new StorePrinterConfig
        {
            StoreId = storeId,
            PrinterPresetId = preset.Id,
            PrinterName = "Impressora do teste",
            ConnectionType = connectionType,
            DeliveryMode = "server-agent",
            WifiIpAddress = "192.168.0.50",
            WifiPort = 9100,
            AutoPrint = true
        });

        await db.SaveChangesAsync();
    }

    private static async Task<PrintAgentClaimedJobDto> ClaimAsync(HttpClient agent)
    {
        var claim = await agent.PostAsync("/api/print-agent/jobs/next", null);
        claim.StatusCode.Should().Be(HttpStatusCode.OK, await claim.Content.ReadAsStringAsync());
        return (await claim.Content.ReadFromJsonAsync<PrintAgentClaimedJobDto>())!;
    }

    private async Task<OrderPrintJobStatus> ReadJobStatusAsync(Guid storeId, long cursor)
    {
        var job = await ReadJobAsync(storeId, cursor);
        job.StoreId.Should().Be(storeId);
        return job.Status;
    }

    private async Task<OrderPrintJob> ReadJobAsync(Guid storeId, long cursor)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await db.OrderPrintJobs.AsNoTracking().SingleAsync(row => row.Cursor == cursor);
    }

    /// <summary>Cursors on the seller's "could not print" list, as the dashboard reads it.</summary>
    private static async Task<List<long>> AttentionCursorsAsync(HttpClient sellerClient)
    {
        var listed = await sellerClient.GetAsync("/api/seller/printing/agent/jobs");
        listed.StatusCode.Should().Be(HttpStatusCode.OK, await listed.Content.ReadAsStringAsync());

        return (await listed.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("items")
            .EnumerateArray()
            .Select(entry => entry.GetProperty("cursor").GetInt64())
            .ToList();
    }

    private async Task ExpireLeaseAsync(Guid storeId, long cursor)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var job = await db.OrderPrintJobs.SingleAsync(row => row.Cursor == cursor);
        job.ClaimedUntilUtc = DateTime.UtcNow.AddMinutes(-1);
        await db.SaveChangesAsync();
    }
}

/// <summary>
/// The pairing endpoint is the only anonymous door into a store's print queue, so guessed codes are
/// budgeted per IP. Its own factory keeps the tiny bucket away from the functional tests above.
/// </summary>
public sealed class PrintAgentPairRateLimitTests
{
    [Fact]
    public async Task GuessingCodes_ShouldBeThrottledPerIp()
    {
        using var factory = new TestWebApplicationFactory(
            adminRecoveryEnabled: false,
            adminRecoveryKey: null,
            passwordRecoveryPermitLimit: 50,
            useFakeEmail: false,
            adminStoreContextPermitLimit: null,
            printAgentPairPermitLimit: 1);

        var client = factory.CreateClient();
        var request = new PrintAgentPairRequestDto { Code = "ZZZZZZ", DeviceName = "Atacante" };

        (await client.PostAsJsonAsync("/api/print-agent/pair", request)).StatusCode
            .Should().Be(HttpStatusCode.BadRequest);

        (await client.PostAsJsonAsync("/api/print-agent/pair", request)).StatusCode
            .Should().Be(HttpStatusCode.TooManyRequests);
    }
}
