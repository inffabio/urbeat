using System.Security.Claims;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;
using Urbeat.Application.DTOs;
using Urbeat.Application.Subscriptions;
using Urbeat.Application.Validators;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Urbeat.WebApi.Controllers;

namespace Urbeat.UnitTests.WebApi;

public sealed class AdminBillingSettingsControllerTests
{
    private static readonly SubscriptionBillingSettingsDto Defaults = new()
    {
        WarningDays = [10, 5, 2, 1],
        GraceDays = 5,
        DefaultChannel = NotificationChannel.Both
    };

    private static readonly Guid ActorId = Guid.NewGuid();

    [Fact]
    public async Task Get_ShouldReturnTheStoredSettings()
    {
        await using var db = CreateDbContext();
        var service = new Mock<ISubscriptionBillingSettingsService>();
        service.Setup(x => x.GetAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Defaults);
        var controller = CreateController(service.Object, db);

        var result = await controller.Get(CancellationToken.None);

        var ok = result.Should().BeOfType<OkObjectResult>().Subject;
        ok.Value.Should().Be(Defaults);
    }

    [Fact]
    public async Task Update_ShouldReturnBadRequest_WhenWarningDaysAreEmpty()
    {
        await using var db = CreateDbContext();
        var service = new Mock<ISubscriptionBillingSettingsService>(MockBehavior.Strict);
        var controller = CreateController(service.Object, db);

        var result = await controller.Update(
            Defaults with { WarningDays = [] },
            CancellationToken.None);

        result.Should().BeAssignableTo<ObjectResult>()
            .Which.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        service.Verify(
            x => x.UpdateAsync(It.IsAny<SubscriptionBillingSettingsDto>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Update_ShouldReturnBadRequest_WhenGraceDaysExceedTheMaximum()
    {
        await using var db = CreateDbContext();
        var service = new Mock<ISubscriptionBillingSettingsService>(MockBehavior.Strict);
        var controller = CreateController(service.Object, db);

        var result = await controller.Update(
            Defaults with { GraceDays = 31 },
            CancellationToken.None);

        result.Should().BeAssignableTo<ObjectResult>()
            .Which.StatusCode.Should().Be(StatusCodes.Status400BadRequest);
        service.Verify(
            x => x.UpdateAsync(It.IsAny<SubscriptionBillingSettingsDto>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task Update_ShouldPersistTheSettingsAndWriteTheAuditLog()
    {
        await using var db = CreateDbContext();
        var request = Defaults with { WarningDays = [7, 3], GraceDays = 2, DefaultChannel = NotificationChannel.Email };
        var service = new Mock<ISubscriptionBillingSettingsService>();
        service.Setup(x => x.UpdateAsync(request, It.IsAny<CancellationToken>())).ReturnsAsync(request);
        var controller = CreateController(service.Object, db, remoteIp: "203.0.113.10");

        var result = await controller.Update(request, CancellationToken.None);

        var ok = result.Should().BeOfType<OkObjectResult>().Subject;
        ok.Value.Should().Be(request);
        service.Verify(x => x.UpdateAsync(request, It.IsAny<CancellationToken>()), Times.Once);

        var audit = await db.AuditLogs.SingleAsync();
        audit.UserId.Should().Be(ActorId);
        audit.Event.Should().Be("SubscriptionBillingSettingsUpdated");
        audit.Entity.Should().Be("SubscriptionBillingSettings");
        audit.IpAddress.Should().Be("203.0.113.10");
        audit.Description.Should().NotBeNullOrWhiteSpace();
    }

    [Fact]
    public async Task Update_ShouldReturnForbid_WhenTheActorClaimIsMissing()
    {
        await using var db = CreateDbContext();
        var service = new Mock<ISubscriptionBillingSettingsService>(MockBehavior.Strict);
        var controller = CreateController(service.Object, db, actorId: Guid.Empty);

        var result = await controller.Update(Defaults, CancellationToken.None);

        result.Should().BeOfType<ForbidResult>();
    }

    private static AdminBillingSettingsController CreateController(
        ISubscriptionBillingSettingsService service,
        ApplicationDbContext db,
        Guid? actorId = null,
        string? remoteIp = null)
    {
        Claim[] claims = actorId == Guid.Empty
            ? []
            : [new Claim(ClaimTypes.NameIdentifier, (actorId ?? ActorId).ToString())];
        var httpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity(claims, "test"))
        };

        if (remoteIp is not null)
        {
            httpContext.Connection.RemoteIpAddress = System.Net.IPAddress.Parse(remoteIp);
        }

        return new AdminBillingSettingsController(
            service,
            new SubscriptionBillingSettingsDtoValidator(),
            db,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<AdminBillingSettingsController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = httpContext }
        };
    }

    private static ApplicationDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        return new ApplicationDbContext(options);
    }
}
