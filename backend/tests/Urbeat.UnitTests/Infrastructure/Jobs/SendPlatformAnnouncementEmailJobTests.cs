using FluentAssertions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Jobs;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Email;

namespace Urbeat.UnitTests.Infrastructure.Jobs;

/// <summary>
/// Entrega por e-mail de comunicados. O conteúdo é texto livre do administrador: ele precisa
/// sair codificado no HTML, a chave de idempotência precisa ser determinística e válida como
/// <c>Message-Id</c>, e uma nova reentrega não pode repetir o e-mail de quem já recebeu.
/// </summary>
public sealed class SendPlatformAnnouncementEmailJobTests : IDisposable
{
    private static readonly System.Text.RegularExpressions.Regex MessageIdLocalPart =
        new(@"^[A-Za-z0-9_~-]+(?:\.[A-Za-z0-9_~-]+)*$", System.Text.RegularExpressions.RegexOptions.Compiled);

    private readonly string _dbName = $"urbeat-announcement-email-{Guid.NewGuid():N}";
    private readonly ApplicationDbContext _db;
    private readonly RecordingEmailService _email = new();
    private readonly Mock<UserManager<IdentityUser<Guid>>> _userManager = CreateUserManagerMock();

    public SendPlatformAnnouncementEmailJobTests()
    {
        _db = CreateDbContext();
    }

    public void Dispose()
    {
        _db.Dispose();
    }

    [Fact]
    public async Task ExecuteAsync_ShouldSendOneEmailWithDeterministicKey_AndStampTheInboxItem()
    {
        var (announcement, recipientId) = await SeedAnnouncementWithInboxItem();
        SeedUser(recipientId, "lojista@teste.com");

        await CreateSut().ExecuteAsync(announcement.Id, recipientId);

        _email.Sent.Should().ContainSingle();
        _email.Sent[0].ToAddress.Should().Be("lojista@teste.com");
        _email.Sent[0].Subject.Should().Contain("Manutenção programada");
        _email.Sent[0].IdempotencyKey.Should()
            .Be(SendPlatformAnnouncementEmailJob.CreateMessageIdempotencyKey(announcement.Id, recipientId));
        MessageIdLocalPart.IsMatch(_email.Sent[0].IdempotencyKey!).Should().BeTrue();

        var item = await _db.SellerInboxItems.SingleAsync();
        item.EmailSentAtUtc.Should().NotBeNull();
    }

    [Fact]
    public async Task ExecuteAsync_ShouldSkip_WhenTheInboxItemIsAlreadyStamped()
    {
        var (announcement, recipientId) = await SeedAnnouncementWithInboxItem();
        SeedUser(recipientId, "lojista@teste.com");
        var item = await _db.SellerInboxItems.SingleAsync();
        item.EmailSentAtUtc = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        await CreateSut().ExecuteAsync(announcement.Id, recipientId);

        _email.Sent.Should().BeEmpty();
    }

    [Fact]
    public async Task ExecuteAsync_ShouldSkip_WhenTheAnnouncementNoLongerExists()
    {
        SeedUser(Guid.NewGuid(), "lojista@teste.com");

        await CreateSut().ExecuteAsync(Guid.NewGuid(), Guid.NewGuid());

        _email.Sent.Should().BeEmpty();
    }

    [Fact]
    public async Task ExecuteAsync_ShouldSendToEmailOnlyAnnouncements_EvenWithoutInboxItem()
    {
        var announcement = new PlatformAnnouncement
        {
            Title = "Só e-mail",
            Message = "Mensagem",
            Channel = NotificationChannel.Email,
            Audience = AnnouncementAudience.SpecificSeller
        };
        _db.PlatformAnnouncements.Add(announcement);
        await _db.SaveChangesAsync();
        var recipientId = Guid.NewGuid();
        SeedUser(recipientId, "lojista@teste.com");

        await CreateSut().ExecuteAsync(announcement.Id, recipientId);

        _email.Sent.Should().ContainSingle();
        (await _db.SellerInboxItems.CountAsync()).Should().Be(0);
    }

    [Fact]
    public async Task ExecuteAsync_ShouldHtmlEncodeAdminSuppliedText()
    {
        var (announcement, recipientId) = await SeedAnnouncementWithInboxItem();
        announcement.Title = "<script>alert('t')</script>";
        announcement.Message = "Olá & <b>tudo</b>?\nSegunda linha.";
        await _db.SaveChangesAsync();
        SeedUser(recipientId, "lojista@teste.com");

        await CreateSut().ExecuteAsync(announcement.Id, recipientId);

        var html = _email.Sent.Single().HtmlBody;
        html.Should().NotContain("<script>alert");
        html.Should().Contain("&lt;script&gt;");
        // WebUtility.HtmlEncode também converte acentos em entidades numéricas (á → &#225;),
        // então a asserção verifica a semântica: markup escapado e quebra de linha preservada.
        html.Should().Contain("&amp; &lt;b&gt;tudo&lt;/b&gt;?<br />Segunda linha.");
    }

    [Fact]
    public async Task ExecuteAsync_ShouldRethrow_AndKeepTheItemUnstamped_WhenDeliveryFails()
    {
        var (announcement, recipientId) = await SeedAnnouncementWithInboxItem();
        SeedUser(recipientId, "lojista@teste.com");
        _email.FailWith = new InvalidOperationException("smtp offline");

        var act = () => CreateSut().ExecuteAsync(announcement.Id, recipientId);

        await act.Should().ThrowAsync<InvalidOperationException>();
        (await _db.SellerInboxItems.SingleAsync()).EmailSentAtUtc.Should().BeNull();
    }

    [Fact]
    public void CreateMessageIdempotencyKey_ShouldBeDistinctPerRecipient()
    {
        var announcementId = Guid.NewGuid();

        var first = SendPlatformAnnouncementEmailJob.CreateMessageIdempotencyKey(announcementId, Guid.NewGuid());
        var second = SendPlatformAnnouncementEmailJob.CreateMessageIdempotencyKey(announcementId, Guid.NewGuid());

        first.Should().NotBe(second);
        MessageIdLocalPart.IsMatch(first).Should().BeTrue();
        MessageIdLocalPart.IsMatch(second).Should().BeTrue();
    }

    private SendPlatformAnnouncementEmailJob CreateSut() => new(
        _db,
        _email,
        _userManager.Object,
        Options.Create(new EmailConfirmationOptions { FrontendBaseUrl = "https://app.urbeat.test/" }),
        NullLogger<SendPlatformAnnouncementEmailJob>.Instance);

    private async Task<(PlatformAnnouncement Announcement, Guid RecipientId)> SeedAnnouncementWithInboxItem()
    {
        var announcement = new PlatformAnnouncement
        {
            Title = "Manutenção programada",
            Message = "O painel ficará indisponível das 22h às 23h.",
            Channel = NotificationChannel.Both,
            Audience = AnnouncementAudience.SpecificSeller
        };
        _db.PlatformAnnouncements.Add(announcement);

        var recipientId = Guid.NewGuid();
        _db.SellerInboxItems.Add(new SellerInboxItem
        {
            RecipientUserId = recipientId,
            Kind = SellerInboxItemKind.Announcement,
            Channel = NotificationChannel.Both,
            Title = announcement.Title,
            Message = announcement.Message,
            AnnouncementId = announcement.Id,
            OccurrenceKey = $"announcement:{announcement.Id}:{recipientId}"
        });

        await _db.SaveChangesAsync();
        return (announcement, recipientId);
    }

    private void SeedUser(Guid userId, string email)
    {
        var user = new IdentityUser<Guid>
        {
            Id = userId,
            Email = email,
            UserName = email
        };

        _userManager.Setup(x => x.FindByIdAsync(userId.ToString())).ReturnsAsync(user);
    }

    private ApplicationDbContext CreateDbContext() => new(
        new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(_dbName)
            .Options);

    private static Mock<UserManager<IdentityUser<Guid>>> CreateUserManagerMock()
    {
        var storeMock = new Mock<IUserStore<IdentityUser<Guid>>>();
        return new Mock<UserManager<IdentityUser<Guid>>>(
            storeMock.Object, null!, null!, null!, null!, null!, null!, null!, null!);
    }

    private sealed class RecordingEmailService : IEmailService
    {
        public List<(string ToAddress, string Subject, string HtmlBody, string? IdempotencyKey)> Sent { get; } = [];

        public Exception? FailWith { get; set; }

        public Task<string?> SendAsync(
            string toAddress,
            string toName,
            string subject,
            string htmlBody,
            string? textBody = null,
            string? idempotencyKey = null,
            CancellationToken cancellationToken = default)
        {
            if (FailWith is not null)
            {
                throw FailWith;
            }

            Sent.Add((toAddress, subject, htmlBody, idempotencyKey));
            return Task.FromResult<string?>(Guid.NewGuid().ToString());
        }
    }
}
