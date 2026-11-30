using Urbeat.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Urbeat.Infrastructure.Persistence.Configurations;

public sealed class PrintAgentDeviceConfiguration : IEntityTypeConfiguration<PrintAgentDevice>
{
    public void Configure(EntityTypeBuilder<PrintAgentDevice> builder)
    {
        builder.ToTable("PrintAgentDevices");

        builder.HasKey(x => x.Id);

        // One agent per store. Pairing a second phone replaces the row (rotating the token), so the
        // token lookup is always unambiguous and an old phone can never keep claiming after a
        // replacement.
        builder.HasIndex(x => x.StoreId).IsUnique();
        builder.HasIndex(x => x.TokenHash).IsUnique();

        builder.Property(x => x.Name).HasMaxLength(120).IsRequired();
        builder.Property(x => x.TokenHash).HasMaxLength(200).IsRequired();
        builder.Property(x => x.Platform).HasMaxLength(30);
        builder.Property(x => x.AppVersion).HasMaxLength(40);

        builder.HasOne<Store>()
            .WithMany()
            .HasForeignKey(x => x.StoreId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class PrintAgentPairingCodeConfiguration : IEntityTypeConfiguration<PrintAgentPairingCode>
{
    public void Configure(EntityTypeBuilder<PrintAgentPairingCode> builder)
    {
        builder.ToTable("PrintAgentPairingCodes");

        builder.HasKey(x => x.Id);
        builder.HasIndex(x => x.CodeHash).IsUnique();
        builder.HasIndex(x => new { x.StoreId, x.ExpiresAtUtc });

        builder.Property(x => x.CodeHash).HasMaxLength(200).IsRequired();

        builder.HasOne<Store>()
            .WithMany()
            .HasForeignKey(x => x.StoreId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
