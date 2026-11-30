using System.Text.Json;
using System.Text.Json.Serialization;
using FluentAssertions;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Outbox;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Outbox;
using Urbeat.Infrastructure.Outbox.Handlers;
using Urbeat.Infrastructure.Persistence;
using Urbeat.Infrastructure.Services.Email;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;

namespace Urbeat.UnitTests.Infrastructure;

public sealed class OutboxHandlerTests
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    private static OutboxMessage MessageOf(string type, object payload) => new()
    {
        Id = Guid.NewGuid(),
        Type = type,
        AggregateId = Guid.NewGuid(),
        Payload = JsonSerializer.Serialize(payload, JsonOptions)
    };

    private static (ApplicationDbContext Db, IOutboxDeliveryTracker Tracker) CreateTracker()
    {
        var db = new ApplicationDbContext(
            new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseInMemoryDatabase($"urbeat-handler-{Guid.NewGuid()}")
                .Options);
        return (db, new OutboxDeliveryTracker(db));
    }

    private static Mock<UserManager<IdentityUser<Guid>>> CreateUserManagerMock()
    {
        var store = new Mock<IUserStore<IdentityUser<Guid>>>();
        return new Mock<UserManager<IdentityUser<Guid>>>(
            store.Object, null!, null!, null!, null!, null!, null!, null!, null!);
    }

    [Fact]
    public async Task OrderSignalRHandler_ShouldPublishOrderStatusUpdated_ForSellerDrivenChanges()
    {
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var (db, _) = CreateTracker();
        var handler = new OrderSignalRHandler(notificationService.Object, NullLogger<OrderSignalRHandler>.Instance);
        var orderId = Guid.NewGuid();
        var customerUserId = Guid.NewGuid();
        var changedAtUtc = new DateTime(2026, 8, 29, 12, 0, 0, DateTimeKind.Utc);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            Code = "URB-123456",
            NewStatus = OrderStatus.Preparing,
            ChangedAtUtc = changedAtUtc,
            Source = "Seller"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.NotifyCustomerOrderStatusUpdatedAsync(customerUserId, orderId, "URB-123456", OrderStatus.Preparing, changedAtUtc, It.IsAny<CancellationToken>()),
            Times.Once);
        // SignalR is at-least-once; no delivery marker is recorded for live pushes.
        db.OutboxDeliveries.Local.Should().BeEmpty();
    }

    [Fact]
    public async Task OrderSignalRHandler_ShouldTreatLivePushFailureAsBestEffort_SoOrderCompletes()
    {
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        var logger = new CapturingLogger<OrderSignalRHandler>();
        var handler = new OrderSignalRHandler(notificationService.Object, logger);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = Guid.NewGuid(),
            NewStatus = OrderStatus.Received,
            Source = "Seller"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        result.Retryable.Should().BeFalse();
        logger.Warnings.Should().ContainSingle(x => x.Contains("SignalR"));
    }

    [Theory]
    [InlineData("Seller")]
    [InlineData("Webhook")]
    [InlineData("Mock")]
    [InlineData("DeliveryRoute")]
    [InlineData("IndividualDeliveryLink")]
    [InlineData("Checkout")]
    [InlineData("Customer")]
    public async Task OrderSignalRHandler_ShouldPublishCustomerStatusUpdate_ForEveryStatusChangeSource(string source)
    {
        // Regression: only the "Seller" source used to reach the customer hub. Every producer of
        // OrderStatusChanged must reach the customer's live tracking regardless of its source.
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new OrderSignalRHandler(notificationService.Object, NullLogger<OrderSignalRHandler>.Instance);
        var orderId = Guid.NewGuid();
        var customerUserId = Guid.NewGuid();
        var changedAtUtc = new DateTime(2026, 11, 17, 12, 0, 0, DateTimeKind.Utc);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            Code = "URB-REALTIME",
            NewStatus = OrderStatus.Delivered,
            ChangedAtUtc = changedAtUtc,
            Source = source
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.NotifyCustomerOrderStatusUpdatedAsync(
                customerUserId, orderId, "URB-REALTIME", OrderStatus.Delivered, changedAtUtc, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task OrderSignalRHandler_ShouldKeepTheSellerPushRuleUnchanged_ForCustomerOnlyPush()
    {
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new OrderSignalRHandler(notificationService.Object, NullLogger<OrderSignalRHandler>.Instance);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = Guid.NewGuid(),
            CustomerUserId = Guid.NewGuid(),
            NewStatus = OrderStatus.Delivered,
            Source = "DeliveryRoute"
        });

        await handler.HandleAsync(message);

        // The customer push is source-independent; the seller push keeps its current rule.
        notificationService.Verify(
            x => x.NotifySellerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task OrderSignalRHandler_ShouldReachTheSeller_WhenTheCustomerConfirmsTheDelivery()
    {
        // The confirmation has no status transition, so the seller board only learns about it
        // through this live event; without it the card would stay on the delivery column.
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        notificationService
            .Setup(x => x.NotifySellerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new OrderSignalRHandler(notificationService.Object, NullLogger<OrderSignalRHandler>.Instance);
        var orderId = Guid.NewGuid();
        var customerUserId = Guid.NewGuid();
        var sellerUserId = Guid.NewGuid();
        var changedAtUtc = new DateTime(2026, 11, 30, 12, 0, 0, DateTimeKind.Utc);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            SellerUserId = sellerUserId,
            Code = "URB-CONFIRM",
            PreviousStatus = OrderStatus.Delivered,
            NewStatus = OrderStatus.Delivered,
            ChangedAtUtc = changedAtUtc,
            Source = "Customer"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.NotifySellerOrderStatusUpdatedAsync(
                sellerUserId, orderId, "URB-CONFIRM", OrderStatus.Delivered, changedAtUtc, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task OrderSignalRHandler_ShouldNotReachTheSeller_WhenTheSellerCompletesTheOrder()
    {
        // The seller completing the card is a seller-driven action, so the seller hub has nothing
        // new to learn; only the customer storefront has to leave the wait state.
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifyCustomerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new OrderSignalRHandler(notificationService.Object, NullLogger<OrderSignalRHandler>.Instance);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = Guid.NewGuid(),
            CustomerUserId = Guid.NewGuid(),
            SellerUserId = Guid.NewGuid(),
            NewStatus = OrderStatus.Delivered,
            PreviousStatus = OrderStatus.Delivered,
            Source = "Seller"
        });

        await handler.HandleAsync(message);

        notificationService.Verify(
            x => x.NotifySellerOrderStatusUpdatedAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<OrderStatus>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task OrderAcceptedForPrintingHandler_ShouldPushSellerAcceptanceEvent()
    {
        var sellerUserId = Guid.NewGuid();
        var storeId = Guid.NewGuid();
        var orderId = Guid.NewGuid();
        var acceptedAtUtc = new DateTime(2026, 10, 19, 12, 0, 0, DateTimeKind.Utc);
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifySellerOrderAcceptedForPrintingAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<int>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        var handler = new OrderAcceptedForPrintingSignalRHandler(
            notificationService.Object,
            NullLogger<OrderAcceptedForPrintingSignalRHandler>.Instance);

        var message = MessageOf(OutboxEventTypes.OrderAcceptedForPrinting, new OrderAcceptedForPrintingEvent
        {
            OrderId = orderId,
            StoreId = storeId,
            SellerUserId = sellerUserId,
            Code = "URB-ACCEPT",
            Sequence = 2,
            AcceptedAtUtc = acceptedAtUtc
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.NotifySellerOrderAcceptedForPrintingAsync(
                sellerUserId, orderId, storeId, "URB-ACCEPT", 2, acceptedAtUtc, It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task OrderAcceptedForPrintingHandler_ShouldRetry_WhenSellerPushFails()
    {
        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.NotifySellerOrderAcceptedForPrintingAsync(
                It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<int>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);
        var handler = new OrderAcceptedForPrintingSignalRHandler(
            notificationService.Object,
            NullLogger<OrderAcceptedForPrintingSignalRHandler>.Instance);

        var message = MessageOf(OutboxEventTypes.OrderAcceptedForPrinting, new OrderAcceptedForPrintingEvent
        {
            OrderId = Guid.NewGuid(),
            StoreId = Guid.NewGuid(),
            SellerUserId = Guid.NewGuid(),
            Code = "URB-ACCEPT",
            Sequence = 2,
            AcceptedAtUtc = DateTime.UtcNow
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeTrue();
    }

    [Fact]
    public async Task OrderAcceptedForPrintingHandler_ShouldFailPermanently_WhenOwnershipIdentifiersAreMissing()
    {
        var notificationService = new Mock<INotificationService>();
        var handler = new OrderAcceptedForPrintingSignalRHandler(
            notificationService.Object,
            NullLogger<OrderAcceptedForPrintingSignalRHandler>.Instance);

        var result = await handler.HandleAsync(MessageOf(OutboxEventTypes.OrderAcceptedForPrinting, new OrderAcceptedForPrintingEvent()));

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeFalse();
        notificationService.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task NotificationHandler_ShouldPushCustomerAndSellerNotifications()
    {
        await using var db = CreateDbContext();
        var customerUserId = Guid.NewGuid();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.AddRange(
            new Notification { RecipientUserId = sellerUserId, OrderId = orderId, Type = NotificationType.NewOrder, Title = "Novo pedido", Message = "novo" },
            new Notification { RecipientUserId = customerUserId, OrderId = orderId, Type = NotificationType.OrderReceived, Title = "Recebido", Message = "ok" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.PushSellerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        notificationService
            .Setup(x => x.PushCustomerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var handler = new NotificationHandler(notificationService.Object, db);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            SellerUserId = sellerUserId,
            PreviousStatus = OrderStatus.Preparing,
            NewStatus = OrderStatus.Received
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.PushSellerNotificationAsync(sellerUserId, It.Is<Notification>(n => n.Type == NotificationType.NewOrder), It.IsAny<CancellationToken>()),
            Times.Once);
        notificationService.Verify(
            x => x.PushCustomerNotificationAsync(customerUserId, It.Is<Notification>(n => n.Type == NotificationType.OrderReceived), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task NotificationHandler_ShouldPushSellerNewOrder_OnOrderCreated()
    {
        await using var db = CreateDbContext();
        var customerUserId = Guid.NewGuid();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.AddRange(
            new Notification { RecipientUserId = sellerUserId, OrderId = orderId, Type = NotificationType.NewOrder, Title = "Novo pedido", Message = "novo" },
            new Notification { RecipientUserId = customerUserId, OrderId = orderId, Type = NotificationType.OrderReceived, Title = "Recebido", Message = "ok" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.PushSellerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);
        notificationService
            .Setup(x => x.PushCustomerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var handler = new NotificationHandler(notificationService.Object, db);

        var message = MessageOf(OutboxEventTypes.OrderCreated, new OrderCreatedEvent
        {
            OrderId = orderId,
            StoreId = Guid.NewGuid(),
            CustomerUserId = customerUserId,
            SellerUserId = sellerUserId,
            Code = "URB-123456",
            Status = OrderStatus.Received
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.PushSellerNotificationAsync(sellerUserId, It.Is<Notification>(n => n.OrderId == orderId && n.Type == NotificationType.NewOrder), It.IsAny<CancellationToken>()),
            Times.Once);
        notificationService.Verify(
            x => x.PushCustomerNotificationAsync(customerUserId, It.Is<Notification>(n => n.OrderId == orderId && n.Type == NotificationType.OrderReceived), It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task NotificationHandler_ShouldPushCustomerStatusUpdate_OnOrderStatusChanged()
    {
        await using var db = CreateDbContext();
        var customerUserId = Guid.NewGuid();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.Add(
            new Notification { RecipientUserId = customerUserId, OrderId = orderId, Type = NotificationType.OrderPreparing, Title = "Em preparo", Message = "preparando" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.PushCustomerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var handler = new NotificationHandler(notificationService.Object, db);

        var message = MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            SellerUserId = sellerUserId,
            Code = "URB-123456",
            PreviousStatus = OrderStatus.Received,
            NewStatus = OrderStatus.Preparing,
            ChangedAtUtc = new DateTime(2026, 10, 24, 12, 0, 0, DateTimeKind.Utc)
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        notificationService.Verify(
            x => x.PushCustomerNotificationAsync(customerUserId, It.Is<Notification>(n => n.OrderId == orderId && n.Type == NotificationType.OrderPreparing), It.IsAny<CancellationToken>()),
            Times.Once);
        notificationService.Verify(
            x => x.PushSellerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task NotificationHandler_ShouldSkipTheDurablePush_WhenTheEventHasNoStatusTransition()
    {
        // Delivery confirmation and seller completion reuse OrderStatusChanged to reach the live
        // hubs. The durable rows for the current status were already pushed when the order entered
        // it, so reusing the transition path would deliver the same notification twice.
        await using var db = CreateDbContext();
        var customerUserId = Guid.NewGuid();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.Add(
            new Notification { RecipientUserId = customerUserId, OrderId = orderId, Type = NotificationType.OrderDelivered, Title = "Entregue", Message = "entregue" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        var handler = new NotificationHandler(notificationService.Object, db);

        var result = await handler.HandleAsync(MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            CustomerUserId = customerUserId,
            SellerUserId = sellerUserId,
            Code = "URB-CONFIRM",
            PreviousStatus = OrderStatus.Delivered,
            NewStatus = OrderStatus.Delivered,
            ChangedAtUtc = new DateTime(2026, 11, 30, 12, 0, 0, DateTimeKind.Utc),
            Source = "Customer"
        }));

        result.Success.Should().BeTrue();
        notificationService.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task NotificationHandler_ShouldRetry_WhenLivePushFails()
    {
        await using var db = CreateDbContext();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.Add(
            new Notification { RecipientUserId = sellerUserId, OrderId = orderId, Type = NotificationType.NewOrder, Title = "Novo pedido", Message = "novo" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.PushSellerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(false);

        var handler = new NotificationHandler(notificationService.Object, db);

        var result = await handler.HandleAsync(MessageOf(OutboxEventTypes.OrderStatusChanged, new OrderStatusChangedEvent
        {
            OrderId = orderId,
            SellerUserId = sellerUserId,
            PreviousStatus = OrderStatus.Preparing,
            NewStatus = OrderStatus.Received
        }));

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeTrue();
        result.Error.Should().Contain("SignalR");
    }

    [Fact]
    public async Task NotificationHandler_ShouldNotDuplicateNotificationRows_WhenTheSameEventIsDeliveredTwice()
    {
        await using var db = CreateDbContext();
        var sellerUserId = Guid.NewGuid();
        var orderId = Guid.NewGuid();

        db.Notifications.Add(
            new Notification { RecipientUserId = sellerUserId, OrderId = orderId, Type = NotificationType.NewOrder, Title = "Novo pedido", Message = "novo" });
        await db.SaveChangesAsync();

        var notificationService = new Mock<INotificationService>();
        notificationService
            .Setup(x => x.PushSellerNotificationAsync(It.IsAny<Guid>(), It.IsAny<Notification>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(true);

        var handler = new NotificationHandler(notificationService.Object, db);
        var message = MessageOf(OutboxEventTypes.OrderCreated, new OrderCreatedEvent
        {
            OrderId = orderId,
            SellerUserId = sellerUserId,
            Status = OrderStatus.Received
        });

        var first = await handler.HandleAsync(message);
        var second = await handler.HandleAsync(message);

        first.Success.Should().BeTrue();
        second.Success.Should().BeTrue();
        (await db.Notifications.CountAsync()).Should().Be(1);
        notificationService.Verify(
            x => x.PushSellerNotificationAsync(sellerUserId, It.Is<Notification>(n => n.OrderId == orderId && n.Type == NotificationType.NewOrder), It.IsAny<CancellationToken>()),
            Times.Exactly(2));
    }

    [Fact]
    public async Task EmailHandler_ShouldSendEmail_ForEmailChannel()
    {
        var emailService = new Mock<IEmailService>();
        emailService.Setup(x => x.SendAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((string?)null);
        var (_, tracker) = CreateTracker();
        var handler = CreateEmailHandler(emailService.Object, tracker);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Email",
            DeliveryKey = "email-confirm:1",
            Recipient = "user@urbeat.local",
            ToName = "User",
            Subject = "Confirme",
            Body = "<html/>"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        emailService.Verify(
            x => x.SendAsync("user@urbeat.local", "User", "Confirme", "<html/>", null, "email-confirm:1", It.IsAny<CancellationToken>()),
            Times.Once);
    }

    [Fact]
    public async Task EmailHandler_ShouldRenderConfirmationContent_AtSendTime_FromSafeReference()
    {
        var correlationId = Guid.NewGuid();
        var userId = Guid.NewGuid();

        var tokenCache = new Mock<IEmailTokenCache>();
        tokenCache.Setup(x => x.GetConfirmationRequestAsync(correlationId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new EmailConfirmationRequest
            {
                CorrelationId = correlationId,
                UserId = userId,
                ShortCode = "ABC123XYZ",
                Token = "enc-token"
            });

        var userManager = CreateUserManagerMock();
        userManager.Setup(x => x.FindByIdAsync(userId.ToString()))
            .ReturnsAsync(new IdentityUser<Guid> { Id = userId, Email = "user@urbeat.local", UserName = "user@urbeat.local" });

        var emailService = new Mock<IEmailService>();
        emailService.Setup(x => x.SendAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync("provider-msg-id");

        var (db, tracker) = CreateTracker();
        var handler = CreateEmailHandler(emailService.Object, tracker, tokenCache.Object, userManager.Object);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Email",
            DeliveryKey = "email-confirm:req-1",
            Template = "CustomerConfirmation",
            CorrelationId = correlationId,
            UserId = userId
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        emailService.Verify(x => x.SendAsync(
            "user@urbeat.local",
            "user@urbeat.local",
            It.Is<string>(s => s.Contains("Confirme")),
            It.Is<string>(b => b.Contains("/c/ABC123XYZ")),
            null,
            "email-confirm:req-1",
            It.IsAny<CancellationToken>()), Times.Once);

        db.OutboxDeliveries.Local.Should().ContainSingle(x => x.DeliveryKey == "email-confirm:req-1");
        db.OutboxDeliveries.Local.Single().ProviderMessageId.Should().Be("provider-msg-id");
    }

    [Fact]
    public async Task EmailHandler_ShouldFail_WhenConfirmationReferenceIsMissing()
    {
        var tokenCache = new Mock<IEmailTokenCache>();
        tokenCache.Setup(x => x.GetConfirmationRequestAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((EmailConfirmationRequest?)null);
        var userManager = CreateUserManagerMock();
        var emailService = new Mock<IEmailService>();
        var (_, tracker) = CreateTracker();
        var handler = CreateEmailHandler(emailService.Object, tracker, tokenCache.Object, userManager.Object);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Email",
            DeliveryKey = "email-confirm:req-2",
            Template = "CustomerConfirmation",
            CorrelationId = Guid.NewGuid(),
            UserId = Guid.NewGuid()
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeFalse();
        emailService.Verify(x => x.SendAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
            It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task EmailHandler_ShouldSkipSend_WhenAlreadyDelivered()
    {
        var emailService = new Mock<IEmailService>();
        var (db, tracker) = CreateTracker();
        db.OutboxDeliveries.Add(new OutboxDelivery
        {
            OutboxMessageId = Guid.NewGuid(),
            DeliveryKey = "email-confirm:1",
            HandlerType = nameof(EmailHandler),
            DeliveredAtUtc = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var handler = CreateEmailHandler(emailService.Object, tracker);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Email",
            DeliveryKey = "email-confirm:1",
            Recipient = "user@urbeat.local",
            Subject = "Confirme",
            Body = "<html/>"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        emailService.Verify(x => x.SendAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
            It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task EmailHandler_ShouldFailExplicitly_ForUnknownChannel()
    {
        var emailService = new Mock<IEmailService>();
        var (_, tracker) = CreateTracker();
        var handler = CreateEmailHandler(emailService.Object, tracker);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Sms",
            Recipient = "5511999999999",
            Body = "code"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeFalse();
        result.Error.Should().Contain("Sms");
        emailService.Verify(x => x.SendAsync(
            It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
            It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task EmailHandler_ShouldReturnRetryable_WhenProviderFails()
    {
        var emailService = new Mock<IEmailService>();
        emailService.Setup(x => x.SendAsync(
                It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(),
                It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("smtp down"));
        var (_, tracker) = CreateTracker();
        var handler = CreateEmailHandler(emailService.Object, tracker);

        var message = MessageOf(OutboxEventTypes.OutboundMessageRequested, new OutboundMessageRequestedEvent
        {
            Channel = "Email",
            DeliveryKey = "email-confirm:2",
            Recipient = "user@urbeat.local",
            Subject = "Confirme",
            Body = "<html/>"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeFalse();
        result.Retryable.Should().BeTrue();
    }

    [Fact]
    public async Task PrintHandler_ShouldSkipAsBestEffort_WhenPrintAgentIsUnavailable()
    {
        var logger = new CapturingLogger<PrintHandler>();
        var handler = new PrintHandler(logger);
        var message = MessageOf(OutboxEventTypes.OrderCreated, new OrderCreatedEvent
        {
            OrderId = Guid.NewGuid(),
            Code = "URB-123456"
        });

        var result = await handler.HandleAsync(message);

        result.Success.Should().BeTrue();
        result.Retryable.Should().BeFalse();
        logger.Warnings.Should().ContainSingle();
    }

    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<string> Warnings { get; } = new();

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Warning)
            {
                Warnings.Add(formatter(state, exception));
            }
        }
    }

    private static EmailHandler CreateEmailHandler(
        IEmailService emailService,
        IOutboxDeliveryTracker tracker,
        IEmailTokenCache? tokenCache = null,
        UserManager<IdentityUser<Guid>>? userManager = null)
    {
        return new EmailHandler(
            emailService,
            tracker,
            tokenCache ?? new Mock<IEmailTokenCache>().Object,
            userManager ?? CreateUserManagerMock().Object,
            Options.Create(new EmailConfirmationOptions { FrontendBaseUrl = "https://app.urbeat.test" }));
    }

    private static ApplicationDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase($"urbeat-handler-{Guid.NewGuid()}")
            .Options;
        return new ApplicationDbContext(options);
    }
}
