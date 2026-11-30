using Urbeat.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Urbeat.Infrastructure.Persistence.Configurations;

public sealed class OrderPrintJobConfiguration : IEntityTypeConfiguration<OrderPrintJob>
{
    public void Configure(EntityTypeBuilder<OrderPrintJob> builder)
    {
        builder.ToTable("OrderPrintJobs");

        builder.HasKey(x => x.Cursor);
        builder.Property(x => x.Cursor).UseIdentityByDefaultColumn();

        // One job per order — except a deliberate reprint, which must be allowed to coexist with the
        // original. The filter is part of the index so the database enforces it too; a plain unique
        // index would reject the second print of an order the seller reprinted on purpose.
        builder.HasIndex(x => x.OrderId)
            .IsUnique()
            .HasFilter("\"IsReprint\" = false");

        builder.HasIndex(x => new { x.StoreId, x.Status, x.Cursor })
            .HasDatabaseName("IX_OrderPrintJobs_StoreId_Status_Cursor");

        // Claim query: the agent scans its own channel for Pending rows in cursor order.
        builder.HasIndex(x => new { x.DeliveryChannel, x.StoreId, x.Status, x.Cursor })
            .HasDatabaseName("IX_OrderPrintJobs_Channel_StoreId_Status_Cursor");

        builder.Property(x => x.Code).HasMaxLength(16).IsRequired();
        builder.Property(x => x.Status).HasConversion<int>();
        builder.Property(x => x.DeliveryChannel).HasConversion<int>().HasDefaultValue(PrintDeliveryChannel.Browser);
        builder.Property(x => x.LastError).HasMaxLength(500);
        builder.Property(x => x.LastOperationKey).HasMaxLength(320);
        builder.Property(x => x.TargetSnapshotJson).HasMaxLength(4000);
        builder.Property(x => x.PayloadSha256).HasMaxLength(64);
        builder.Property(x => x.ClaimToken).HasMaxLength(64);

        builder.HasOne<Order>()
            .WithMany()
            .HasForeignKey(x => x.OrderId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
