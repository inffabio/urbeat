using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Urbeat.Application.Printing;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Services.Printing;

/// <summary>
/// Renders the ESC/POS payload a <see cref="PrintDeliveryChannel.ServerAgent"/> job carries, reading
/// the order data the dashboard would have used. Rendering lives here instead of in
/// <c>OrderService</c> because the claim path must be able to do the same work when a job was stored
/// without bytes (a rendering failure at acceptance never blocks the order).
/// </summary>
public static class PrintJobPayloadFactory
{
    /// <summary>
    /// Fills <see cref="OrderPrintJob.Payload"/>, <see cref="OrderPrintJob.PayloadSha256"/> and
    /// <see cref="OrderPrintJob.TargetSnapshotJson"/>.
    /// </summary>
    /// <remarks>
    /// Never throws: a ticket that cannot be rendered must not roll back an accepted order. The job
    /// is left without a payload and the claim path retries the render once; when that also fails the
    /// job is marked Failed and the seller reprints it from the dashboard.
    /// </remarks>
    public static async Task<bool> TryAttachPayloadAsync(
        ApplicationDbContext dbContext,
        OrderPrintJob job,
        Order order,
        StorePrinterConfig config,
        CancellationToken cancellationToken)
    {
        try
        {
            var storeName = await dbContext.Stores
                .AsNoTracking()
                .Where(store => store.Id == order.StoreId)
                .Select(store => store.Name)
                .SingleOrDefaultAsync(cancellationToken);

            // Same order the dashboard receives from the API, so the item lines match line for line.
            var items = await dbContext.OrderItems
                .AsNoTracking()
                .Where(item => item.OrderId == order.Id)
                .OrderBy(item => item.CreatedAtUtc)
                .ToListAsync(cancellationToken);

            var printable = PrintOrderMapper.ToPrintableOrder(
                order,
                items,
                await LoadCustomerNameAsync(dbContext, order.CustomerUserId, cancellationToken),
                await LoadCustomerPhoneAsync(dbContext, order.CustomerUserId, cancellationToken),
                await LoadDriverNameAsync(dbContext, order, cancellationToken));

            var payload = EscPosRenderer.RenderOrder(printable, PrintOrderMapper.ToConfig(config, storeName));

            job.Payload = payload;
            job.PayloadSha256 = EscPosRenderer.Sha256Hex(payload);
            job.TargetSnapshotJson = JsonSerializer.Serialize(PrintOrderMapper.ToTargetSnapshot(config));
            return true;
        }
        catch (Exception exception)
        {
            Serilog.Log.Error(
                exception,
                "Could not render the server-agent print payload | OrderId={OrderId} | StoreId={StoreId}",
                order.Id,
                order.StoreId);
            return false;
        }
    }

    /// <summary>The name the dashboard prints as "Cliente:", stored as a user claim.</summary>
    public static Task<string?> LoadCustomerNameAsync(
        ApplicationDbContext dbContext,
        Guid customerUserId,
        CancellationToken cancellationToken) =>
        dbContext.UserClaims
            .AsNoTracking()
            .Where(claim => claim.UserId == customerUserId && claim.ClaimType == "FullName")
            .Select(claim => claim.ClaimValue)
            .SingleOrDefaultAsync(cancellationToken);

    public static Task<string?> LoadCustomerPhoneAsync(
        ApplicationDbContext dbContext,
        Guid customerUserId,
        CancellationToken cancellationToken) =>
        dbContext.Users
            .AsNoTracking()
            .Where(user => user.Id == customerUserId)
            .Select(user => user.PhoneNumber)
            .SingleOrDefaultAsync(cancellationToken);

    /// <summary>Motoboy assigned to the order; only delivery orders can have one.</summary>
    public static async Task<string?> LoadDriverNameAsync(
        ApplicationDbContext dbContext,
        Order order,
        CancellationToken cancellationToken)
    {
        if (order.FulfillmentType != FulfillmentType.Delivery) return null;

        return await (
            from assignment in dbContext.OrderDeliveryAssignments.AsNoTracking()
            join driver in dbContext.DeliveryDrivers.AsNoTracking()
                on assignment.DeliveryDriverId equals driver.Id
            where assignment.OrderId == order.Id
            select driver.FullName
        ).SingleOrDefaultAsync(cancellationToken);
    }
}
