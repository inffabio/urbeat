using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence.Configurations;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Urbeat.Infrastructure.Persistence;

public sealed class ApplicationDbContext
    : IdentityDbContext<IdentityUser<Guid>, IdentityRole<Guid>, Guid>
{
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
        : base(options)
    {
    }

    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();

    public DbSet<UserRoleCredential> UserRoleCredentials => Set<UserRoleCredential>();

    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();

    public DbSet<AdminRecoveryKeyUsage> AdminRecoveryKeyUsages => Set<AdminRecoveryKeyUsage>();

    public DbSet<RolePromotionRequest> RolePromotionRequests => Set<RolePromotionRequest>();

    public DbSet<AdminInvitation> AdminInvitations => Set<AdminInvitation>();

    public DbSet<AdminAccountState> AdminAccountStates => Set<AdminAccountState>();

    public DbSet<AdminStoreAccessContext> AdminStoreAccessContexts => Set<AdminStoreAccessContext>();

    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();

    public DbSet<Store> Stores => Set<Store>();

    public DbSet<CuisineType> CuisineTypes => Set<CuisineType>();

    public DbSet<Plan> Plans => Set<Plan>();

    public DbSet<StoreAddress> StoreAddresses => Set<StoreAddress>();

    public DbSet<StoreBusinessHour> StoreBusinessHours => Set<StoreBusinessHour>();

    public DbSet<StoreDeliveryArea> StoreDeliveryAreas => Set<StoreDeliveryArea>();

    public DbSet<CustomerAddress> CustomerAddresses => Set<CustomerAddress>();

    public DbSet<CustomerPhoneVerification> CustomerPhoneVerifications => Set<CustomerPhoneVerification>();

    public DbSet<Order> Orders => Set<Order>();

    public DbSet<StoreOrderCodeCounter> StoreOrderCodeCounters => Set<StoreOrderCodeCounter>();

    public DbSet<OrderItem> OrderItems => Set<OrderItem>();

    public DbSet<OrderStatusHistory> OrderStatusHistories => Set<OrderStatusHistory>();

    public DbSet<OrderPrintJob> OrderPrintJobs => Set<OrderPrintJob>();

    public DbSet<PrintAgentDevice> PrintAgentDevices => Set<PrintAgentDevice>();

    public DbSet<PrintAgentPairingCode> PrintAgentPairingCodes => Set<PrintAgentPairingCode>();

    public DbSet<Payment> Payments => Set<Payment>();

    public DbSet<PaymentWebhookEvent> PaymentWebhookEvents => Set<PaymentWebhookEvent>();

    public DbSet<WhatsAppWebhookEvent> WhatsAppWebhookEvents => Set<WhatsAppWebhookEvent>();

    public DbSet<PaymentStatusHistory> PaymentStatusHistories => Set<PaymentStatusHistory>();

    public DbSet<Notification> Notifications => Set<Notification>();

    public DbSet<SellerInboxItem> SellerInboxItems => Set<SellerInboxItem>();

    public DbSet<PlatformAnnouncement> PlatformAnnouncements => Set<PlatformAnnouncement>();

    public DbSet<SellerSubscriptionStatus> SellerSubscriptionStatuses => Set<SellerSubscriptionStatus>();

    public DbSet<SellerSubscription> SellerSubscriptions => Set<SellerSubscription>();

    public DbSet<SellerSubscriptionChargeHistory> SellerSubscriptionChargeHistories => Set<SellerSubscriptionChargeHistory>();

    public DbSet<SellerSubscriptionCharge> SellerSubscriptionCharges => Set<SellerSubscriptionCharge>();

    public DbSet<SellerSubscriptionChange> SellerSubscriptionChanges => Set<SellerSubscriptionChange>();

    public DbSet<SellerPlanSelection> SellerPlanSelections => Set<SellerPlanSelection>();

    public DbSet<SubscriptionGatewayConfiguration> SubscriptionGatewayConfigurations => Set<SubscriptionGatewayConfiguration>();

    public DbSet<SubscriptionWebhookEvent> SubscriptionWebhookEvents => Set<SubscriptionWebhookEvent>();
    public DbSet<ProductCategory> ProductCategories => Set<ProductCategory>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<OrderReview> OrderReviews => Set<OrderReview>();

    public DbSet<SystemParameter> SystemParameters => Set<SystemParameter>();

    public DbSet<StorePaymentGatewayConfig> StorePaymentGatewayConfigs => Set<StorePaymentGatewayConfig>();

    public DbSet<PaymentGatewayTransactionLog> PaymentGatewayTransactionLogs => Set<PaymentGatewayTransactionLog>();

    public DbSet<LandingPageContent> LandingPageContents => Set<LandingPageContent>();

    public DbSet<ProductOptionGroup> ProductOptionGroups => Set<ProductOptionGroup>();
    public DbSet<ProductOptionItem> ProductOptionItems => Set<ProductOptionItem>();
    public DbSet<ProductOptionGroupTemplate> ProductOptionGroupTemplates => Set<ProductOptionGroupTemplate>();
    public DbSet<ProductOptionItemTemplate> ProductOptionItemTemplates => Set<ProductOptionItemTemplate>();
    public DbSet<StoreAdditionalGroup> StoreAdditionalGroups => Set<StoreAdditionalGroup>();
    public DbSet<StoreAdditional> StoreAdditionals => Set<StoreAdditional>();
    public DbSet<ProductAdditionalAssignment> ProductAdditionalAssignments => Set<ProductAdditionalAssignment>();
    public DbSet<StoreCustomer> StoreCustomers => Set<StoreCustomer>();

    public DbSet<DeliveryDriver> DeliveryDrivers => Set<DeliveryDriver>();

    public DbSet<StoreDeliveryDriver> StoreDeliveryDrivers => Set<StoreDeliveryDriver>();

    public DbSet<OrderDeliveryAssignment> OrderDeliveryAssignments => Set<OrderDeliveryAssignment>();

    public DbSet<DeliveryRoute> DeliveryRoutes => Set<DeliveryRoute>();

    public DbSet<DeliveryRouteOrder> DeliveryRouteOrders => Set<DeliveryRouteOrder>();

    public DbSet<DeliveryNeighborhood> DeliveryNeighborhoods => Set<DeliveryNeighborhood>();

    public DbSet<DeliveryNeighborhoodAlias> DeliveryNeighborhoodAliases => Set<DeliveryNeighborhoodAlias>();

    public DbSet<City> Cities => Set<City>();

    public DbSet<DeliveryStreet> DeliveryStreets => Set<DeliveryStreet>();

    public DbSet<DeliveryStreetZipCode> DeliveryStreetZipCodes => Set<DeliveryStreetZipCode>();

    public DbSet<StoreDeliveryAreaMigrationIssue> StoreDeliveryAreaMigrationIssues => Set<StoreDeliveryAreaMigrationIssue>();

    public DbSet<ImportRun> ImportRuns => Set<ImportRun>();

    public DbSet<ImportError> ImportErrors => Set<ImportError>();

    public DbSet<ImportDataset> ImportDatasets => Set<ImportDataset>();

    public DbSet<PrinterPreset> PrinterPresets => Set<PrinterPreset>();

    public DbSet<StorePrinterConfig> StorePrinterConfigs => Set<StorePrinterConfig>();

    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    public DbSet<OutboxDelivery> OutboxDeliveries => Set<OutboxDelivery>();

    public DbSet<OutboxHandlerDelivery> OutboxHandlerDeliveries => Set<OutboxHandlerDelivery>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<RefreshToken>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.TokenHash).IsUnique();
            entity.Property(x => x.TokenHash).HasMaxLength(64);
            entity.Property(x => x.Role).HasMaxLength(20);
        });

        builder.Entity<UserRoleCredential>(entity =>
        {
            entity.HasKey(x => x.Id);
            // One credential per person and role. AspNetUsers keeps a single identity per e-mail,
            // so the same e-mail can have Customer and Seller rows with independent passwords.
            entity.HasIndex(x => new { x.UserId, x.Role }).IsUnique();
            // A role promotion request creates at most one credential, and a credential belongs to
            // at most one request. The filtered unique index keeps that link unambiguous, which is
            // what lets a retry reuse the leftover credential safely.
            entity.HasIndex(x => x.RolePromotionRequestId)
                .IsUnique()
                .HasFilter("\"RolePromotionRequestId\" IS NOT NULL");
            // A promotion credential points at the request that created it. Deleting a request must
            // never delete the credential (it is a real login secret), so the link is nullable and
            // set to null; credentials created outside the promotion flow keep it null.
            entity.HasOne<RolePromotionRequest>()
                .WithMany()
                .HasForeignKey(x => x.RolePromotionRequestId)
                .IsRequired(false)
                .OnDelete(DeleteBehavior.SetNull)
                .HasConstraintName("FK_UserRoleCredentials_RolePromotionRequests");
            entity.Property(x => x.Role).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.PasswordHash).HasMaxLength(500).IsRequired();
            entity.Property(x => x.AccessFailedCount).HasDefaultValue(0);
            entity.Property(x => x.LockoutEndUtc).HasColumnType("timestamp with time zone");
            entity.HasOne<IdentityUser<Guid>>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PasswordResetToken>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.UserId);
            entity.Property(x => x.Role).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.TokenHash).HasMaxLength(500).IsRequired();
        });

        builder.Entity<AdminRecoveryKeyUsage>(entity =>
        {
            entity.ToTable("AdminRecoveryKeyUsages");
            entity.HasKey(x => x.Id);
            // Authoritative one-shot guard: two concurrent recoveries with the same key cannot both
            // insert. The raw key is never stored, only its SHA-256 fingerprint.
            entity.HasIndex(x => x.KeyFingerprint).IsUnique();
            entity.Property(x => x.KeyFingerprint).HasMaxLength(64).IsRequired();
            entity.Property(x => x.IpAddress).HasMaxLength(64);
            entity.Property(x => x.UsedAtUtc).HasColumnType("timestamp with time zone");
        });

        builder.Entity<RolePromotionRequest>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.TokenHash).IsUnique();
            // At most one pending (neither applied nor superseded) request per identity and target
            // role. The partial index makes the invariant authoritative in PostgreSQL even if two
            // nodes race past the advisory lock.
            entity.HasIndex(x => new { x.UserId, x.TargetRole })
                .IsUnique()
                .HasFilter("\"ConsumedAtUtc\" IS NULL AND \"SupersededAtUtc\" IS NULL");
            entity.HasIndex(x => new { x.EmailSentAtUtc, x.EmailSendingAtUtc, x.ExpiresAtUtc })
                .HasDatabaseName("IX_RolePromotionRequests_EmailDeliverySweep");
            entity.Property(x => x.NormalizedEmail).HasMaxLength(255).IsRequired();
            entity.Property(x => x.TargetRole).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.PasswordHash).HasMaxLength(500).IsRequired();
            entity.Property(x => x.FullName).HasMaxLength(150);
            entity.Property(x => x.TokenHash).HasMaxLength(64).IsRequired();
            entity.Property(x => x.ExpiresAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ClaimedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ConsumedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.SupersededAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.EmailSentAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.EmailSendingAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ConcurrencyVersion).HasDefaultValue(0).IsConcurrencyToken();
            entity.HasOne<IdentityUser<Guid>>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<AuditLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Event).HasMaxLength(150);
            entity.Property(x => x.Entity).HasMaxLength(150);
            // Additive columns: delegated administrative rows record the real actor, the store owner
            // and the context correlation. Legacy rows keep them null.
            entity.HasIndex(x => x.AdminStoreContextId);
            entity.HasIndex(x => x.ActorUserId);
        });
        builder.Entity<AdminInvitation>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.TokenHash).IsUnique();
            // At most one active link per target and purpose. The partial index is the authoritative
            // safety net; the service translates a conflict into reuse instead of a 500.
            entity.HasIndex(x => new { x.UserId, x.Purpose })
                .IsUnique()
                .HasFilter("\"ConsumedAtUtc\" IS NULL AND \"RevokedAtUtc\" IS NULL AND \"SupersededAtUtc\" IS NULL");
            entity.HasIndex(x => new { x.Email, x.Purpose });
            entity.HasIndex(x => x.ExpiresAtUtc);
            entity.Property(x => x.Email).HasMaxLength(254).IsRequired();
            entity.Property(x => x.Purpose).HasConversion<string>().HasMaxLength(30).IsRequired();
            entity.Property(x => x.TokenHash).HasMaxLength(128).IsRequired();
            entity.Property(x => x.ExpiresAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ConsumedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.RevokedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.SupersededAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.EmailSentAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.EmailSendingAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ClaimedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.ConcurrencyVersion).HasDefaultValue(0).IsConcurrencyToken();
            // No cascade: cancelling a pending invitation must not erase the issuance trail.
            entity.HasOne<IdentityUser<Guid>>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .IsRequired(false)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<AdminAccountState>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.UserId).IsUnique();
            entity.Property(x => x.BlockedAtUtc).HasColumnType("timestamp with time zone");
            entity.HasOne<IdentityUser<Guid>>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Store>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OwnerUserId).IsUnique();
            entity.HasIndex(x => x.Slug).IsUnique();
            entity.Property(x => x.Name).HasMaxLength(120);
            entity.Property(x => x.Slug).HasMaxLength(120);
            entity.Property(x => x.PhoneNumber).HasMaxLength(20);
            entity.Property(x => x.Document).HasMaxLength(14);
            entity.Property(x => x.PixKey).HasMaxLength(50);
            entity.Property(x => x.WebsiteUrl).HasMaxLength(500);
            
            entity.Property(x => x.BannerUrl).HasMaxLength(500);
            entity.Property(x => x.LogoUrl).HasMaxLength(500);
            entity.Property(x => x.IsPublished).HasDefaultValue(false);
            entity.Property(x => x.DeliveryFee).HasPrecision(10, 2);
            entity.Property(x => x.MinimumOrderValue).HasPrecision(10, 2);
            entity.Property(x => x.FreeShippingThreshold).HasPrecision(10, 2);
            entity.Property(x => x.FreeShippingTodayDate).HasColumnType("date");
        });

        builder.Entity<CuisineType>(entity =>
        {
            var cuisineTypeSeedCreatedAtUtc = new DateTime(2026, 7, 28, 23, 47, 40, 0, DateTimeKind.Utc);

            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(80).IsRequired();
            entity.Property(x => x.NormalizedName).HasMaxLength(80).IsRequired();

            // Categorias privadas são únicas dentro da loja (nome normalizado, case-insensitive).
            entity.HasIndex(x => new { x.StoreId, x.NormalizedName })
                .IsUnique()
                .HasFilter("\"StoreId\" IS NOT NULL");

            // Categorias globais padrão não podem ser duplicadas entre si.
            entity.HasIndex(x => x.NormalizedName)
                .IsUnique()
                .HasFilter("\"StoreId\" IS NULL");

            entity.HasOne(x => x.Store)
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasData(
                new { Id = new Guid("b1000000-0000-0000-0000-000000000001"), Name = "Açaíteria", NormalizedName = "acaiteria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000018"), Name = "Batata Recheada", NormalizedName = "batata recheada", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000019"), Name = "Cachorro-quente (Hot Dog)", NormalizedName = "cachorro-quente (hot dog)", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000009"), Name = "Cafeteria", NormalizedName = "cafeteria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000020"), Name = "Caldos e Sopas", NormalizedName = "caldos e sopas", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000004"), Name = "Comida Japonesa", NormalizedName = "comida japonesa", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000021"), Name = "Comida Saudável (Fitness)", NormalizedName = "comida saudavel (fitness)", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000022"), Name = "Confeitaria", NormalizedName = "confeitaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000023"), Name = "Creperia", NormalizedName = "creperia", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000012"), Name = "Doceria", NormalizedName = "doceria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000024"), Name = "Espetinhos e Churrasco", NormalizedName = "espetinhos e churrasco", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000005"), Name = "Hamburgueria", NormalizedName = "hamburgueria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000013"), Name = "Marmitaria", NormalizedName = "marmitaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000025"), Name = "Massas e Lasanhas", NormalizedName = "massas e lasanhas", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000014"), Name = "Padaria", NormalizedName = "padaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000015"), Name = "Pastelaria", NormalizedName = "pastelaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000007"), Name = "Pizzaria", NormalizedName = "pizzaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000026"), Name = "Salgaderia", NormalizedName = "salgaderia", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000027"), Name = "Sorveteria", NormalizedName = "sorveteria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc },
                new { Id = new Guid("b1000000-0000-0000-0000-000000000017"), Name = "Tapiocaria", NormalizedName = "tapiocaria", IsActive = true, IsDefault = true, CreatedAtUtc = cuisineTypeSeedCreatedAtUtc }
            );
        });

        builder.Entity<DeliveryTime>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Plan>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.Name).IsUnique();
            entity.HasIndex(x => x.Level);
            entity.Property(x => x.Name).HasMaxLength(120);
            entity.Property(x => x.Description).HasMaxLength(500);
            entity.Property(x => x.Amount).HasPrecision(10, 2);
            entity.Property(x => x.TrialDays).HasDefaultValue(Plan.DefaultTrialDays);
            entity.Property(x => x.MonthlyEnabled).HasDefaultValue(true);
            entity.Property(x => x.AnnualEnabled).HasDefaultValue(false);
            entity.Property(x => x.AnnualDiscountPercent).HasDefaultValue(0);
            entity.Property(x => x.Level).HasDefaultValue(0);
            entity.Property(x => x.BenefitsJson).HasColumnType("text").HasDefaultValue("[]");
        });

        builder.Entity<StoreAddress>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.StoreId).IsUnique();
            entity.Property(x => x.Street).HasMaxLength(120);
            entity.Property(x => x.Number).HasMaxLength(20);
            entity.Property(x => x.Neighborhood).HasMaxLength(80);
            entity.Property(x => x.City).HasMaxLength(80);
            entity.Property(x => x.State).HasMaxLength(2);
            entity.Property(x => x.ZipCode).HasMaxLength(12);
            entity.Property(x => x.Complement).HasMaxLength(120);
            entity.Property(x => x.Reference).HasMaxLength(200);
            entity.HasOne<Store>()
                .WithOne()
                .HasForeignKey<StoreAddress>(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreDeliveryArea>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Neighborhood).HasMaxLength(150);
            entity.Property(x => x.DeliveryFee).HasPrecision(10, 2);
            entity.Property(x => x.Notes).HasMaxLength(100);
            entity.Property(x => x.DistanceMethod).HasMaxLength(30).IsRequired().HasDefaultValue("haversine");
            // Additive migration (Phase A): the textual name is kept as a transitional fallback and
            // the identifier is resolved by CityId + normalized name. Active rows without an
            // identifier are reported in StoreDeliveryAreaMigrationIssues instead of being deleted.
            // The plain StoreId index is preserved because store/checkout queries still load areas
            // by store during the transitional phase (rows may keep NeighborhoodId null); the
            // filtered unique index below only covers identifiers that were already resolved.
            entity.HasIndex(x => x.StoreId);
            entity.HasIndex(x => new { x.StoreId, x.NeighborhoodId })
                .IsUnique()
                .HasFilter("\"NeighborhoodId\" IS NOT NULL");
            entity.HasOne(x => x.NeighborhoodEntity)
                .WithMany()
                .HasForeignKey(x => x.NeighborhoodId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<Store>()
                .WithMany(x => x.DeliveryAreas)
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreDeliveryAreaMigrationIssue>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.StoreDeliveryAreaId).IsUnique();
            entity.HasIndex(x => x.StoreId);
            entity.Property(x => x.Neighborhood).HasMaxLength(150).IsRequired();
            entity.Property(x => x.NormalizedName).HasMaxLength(255).IsRequired();
            entity.Property(x => x.City).HasMaxLength(255);
            entity.Property(x => x.Uf).HasMaxLength(2);
            entity.Property(x => x.Reason).HasMaxLength(60).IsRequired();
            entity.Property(x => x.Details).HasMaxLength(500);
            entity.Property(x => x.SourceVersion).HasMaxLength(64).IsRequired();
        });

        builder.Entity<DeliveryNeighborhoodAlias>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Alias).HasMaxLength(150).IsRequired();
            entity.Property(x => x.NormalizedAlias).HasMaxLength(255).IsRequired();
            entity.Property(x => x.ApprovalNotes).HasMaxLength(500);
            entity.Property(x => x.ApprovedAtUtc).HasColumnType("timestamp with time zone");

            // One approved/active spelling can resolve to only one canonical neighborhood
            // inside a city. The city is also part of the FK, so an alias cannot cross cities.
            entity.HasIndex(x => new { x.CityId, x.NormalizedAlias })
                .IsUnique()
                .HasFilter("\"IsActive\" = TRUE");
            entity.HasIndex(x => new { x.CanonicalNeighborhoodId, x.IsActive });

            entity.HasOne(x => x.CityEntity)
                .WithMany()
                .HasForeignKey(x => x.CityId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(x => x.CanonicalNeighborhood)
                .WithMany()
                .HasForeignKey(x => x.CanonicalNeighborhoodId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<StoreBusinessHour>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.DayOfWeek }).IsUnique();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.Shifts)
                .WithOne()
                .HasForeignKey(x => x.StoreBusinessHourId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreBusinessHourShift>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.StartTime).HasColumnType("time");
            entity.Property(x => x.EndTime).HasColumnType("time");
        });

        builder.Entity<CustomerAddress>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.UserId);
            entity.Property(x => x.Cep).HasMaxLength(8);
            entity.Property(x => x.Street).HasMaxLength(120);
            entity.Property(x => x.Number).HasMaxLength(20);
            entity.Property(x => x.Neighborhood).HasMaxLength(80);
            entity.Property(x => x.City).HasMaxLength(80);
            entity.Property(x => x.State).HasMaxLength(2);
            entity.Property(x => x.Complement).HasMaxLength(120);
            entity.Property(x => x.Reference).HasMaxLength(200);
        });

        builder.Entity<CustomerPhoneVerification>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.UserId);
            entity.HasIndex(x => x.StoreId);
            entity.Property(x => x.PhoneNumber).HasMaxLength(20).IsRequired();
            entity.Property(x => x.CodeHash).HasMaxLength(128).IsRequired();
            entity.Property(x => x.PendingCep).HasMaxLength(8).IsRequired();
            entity.Property(x => x.PendingStreet).HasMaxLength(120).IsRequired();
            entity.Property(x => x.PendingNumber).HasMaxLength(20).IsRequired();
            entity.Property(x => x.PendingComplement).HasMaxLength(120);
            entity.Property(x => x.PendingNeighborhood).HasMaxLength(80).IsRequired();
            entity.Property(x => x.PendingCity).HasMaxLength(80).IsRequired();
            entity.Property(x => x.PendingState).HasMaxLength(2).IsRequired();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreOrderCodeCounter>(entity =>
        {
            entity.ToTable("StoreOrderCodeCounters", table => table.HasCheckConstraint(
                "CK_StoreOrderCodeCounters_LastSequence",
                "\"LastSequence\" >= 0 AND \"LastSequence\" <= 25999974"));
            entity.HasKey(x => x.StoreId);
            entity.Property(x => x.LastSequence).HasDefaultValue(0).IsRequired();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Order>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.Code }).IsUnique();
            entity.Property(x => x.Code).HasMaxLength(16).IsRequired();
            entity.HasIndex(x => x.CustomerUserId);
            entity.HasIndex(x => x.StoreId);
            entity.HasIndex(x => new { x.StoreId, x.Status, x.CreatedAtUtc });
            entity.Property(x => x.FulfillmentType)
                .HasConversion<int>();
            entity.Property(x => x.AddressCep).HasMaxLength(8);
            entity.Property(x => x.AddressStreet).HasMaxLength(120);
            entity.Property(x => x.AddressNumber).HasMaxLength(20);
            entity.Property(x => x.AddressNeighborhood).HasMaxLength(80);
            entity.Property(x => x.AddressCity).HasMaxLength(80);
            entity.Property(x => x.AddressState).HasMaxLength(2);
            entity.Property(x => x.AddressComplement).HasMaxLength(120);
            entity.Property(x => x.AddressReference).HasMaxLength(200);
            entity.Property(x => x.PickupStoreAddressZipCode).HasMaxLength(8);
            entity.Property(x => x.PickupStoreAddressStreet).HasMaxLength(120);
            entity.Property(x => x.PickupStoreAddressNumber).HasMaxLength(20);
            entity.Property(x => x.PickupStoreAddressNeighborhood).HasMaxLength(80);
            entity.Property(x => x.PickupStoreAddressCity).HasMaxLength(80);
            entity.Property(x => x.PickupStoreAddressState).HasMaxLength(2);
            entity.Property(x => x.PickupStoreAddressComplement).HasMaxLength(120);
            entity.Property(x => x.PickupStoreAddressReference).HasMaxLength(200);
            entity.Property(x => x.Notes).HasMaxLength(500);
            entity.Property(x => x.Subtotal).HasPrecision(10, 2);
            // Seller cancellation audit fields. The actor is derived server-side; the reason is
            // mandatory for the cancel flow and kept for support (never echoed to the customer).
            entity.Property(x => x.CancellationReason).HasMaxLength(500);
            entity.Property(x => x.CancelledBy).HasConversion<int>();
            entity.Property(x => x.CancelledAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.DeliveryFee).HasPrecision(10, 2);
            entity.Property(x => x.Total).HasPrecision(10, 2);
            entity.Property(x => x.CashChangeForAmount).HasPrecision(10, 2);
            entity.Property(x => x.CashReceivedAmount).HasPrecision(10, 2);
            entity.Property(x => x.CashChangeAmount).HasPrecision(10, 2);
            entity.Property(x => x.SellerCompletedAtUtc).IsConcurrencyToken();
            entity.Property(x => x.StatusVersion).IsConcurrencyToken();
            entity.Property(x => x.DeliveryPinHash).HasMaxLength(500);
            entity.Property(x => x.DeliveryPinEncrypted).HasMaxLength(500);
            entity.Property(x => x.DeliveryLinkTokenHash).HasMaxLength(64);
            entity.HasIndex(x => x.DeliveryLinkTokenHash)
                .IsUnique()
                .HasFilter("\"DeliveryLinkTokenHash\" IS NOT NULL");
            // A concurrent PIN confirmation must never overwrite another confirmation. The
            // assignment token below covers attempt/counter races; this one covers the order
            // when it is already Delivered and no status transition happens.
            entity.Property(x => x.DeliveryConfirmedAtUtc).IsConcurrencyToken();
        });

        builder.Entity<DeliveryDriver>(entity =>
        {
            entity.HasKey(x => x.Id);
            // Simple store drivers have no e-mail; the legacy invite flow still needs a unique
            // normalized e-mail when it exists.
            entity.HasIndex(x => x.NormalizedEmail)
                .IsUnique()
                .HasFilter("\"NormalizedEmail\" IS NOT NULL AND \"NormalizedEmail\" <> ''");
            entity.HasIndex(x => x.UserId).IsUnique().HasFilter("\"UserId\" IS NOT NULL");
            entity.Property(x => x.FullName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Email).HasMaxLength(255);
            entity.Property(x => x.NormalizedEmail).HasMaxLength(255);
            entity.Property(x => x.PhoneNumber).HasMaxLength(20);
            entity.Property(x => x.WhatsAppPhoneNumber).HasMaxLength(20);
            entity.HasOne<IdentityUser<Guid>>()
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<StoreDeliveryDriver>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.DeliveryDriverId }).IsUnique();
            entity.HasIndex(x => x.InviteTokenHash).IsUnique().HasFilter("\"InviteTokenHash\" IS NOT NULL");
            entity.Property(x => x.DisplayName).HasMaxLength(120).IsRequired();
            entity.Property(x => x.PhoneNumber).HasMaxLength(20);
            entity.Property(x => x.WhatsAppPhoneNumber).HasMaxLength(20);
            entity.Property(x => x.InviteTokenHash).HasMaxLength(64);
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.DeliveryDriver)
                .WithMany()
                .HasForeignKey(x => x.DeliveryDriverId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<OrderDeliveryAssignment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId).IsUnique();
            entity.HasIndex(x => x.StoreId);
            entity.HasIndex(x => x.DeliveryDriverId);
            entity.Property(x => x.PinAttemptCount).HasDefaultValue(0);
            entity.Property(x => x.ConcurrencyVersion).HasDefaultValue(0).IsConcurrencyToken();
            entity.HasOne<Order>()
                .WithMany()
                .HasForeignKey(x => x.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.DeliveryDriver)
                .WithMany()
                .HasForeignKey(x => x.DeliveryDriverId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<DeliveryRoute>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.TokenHash).IsUnique();
            entity.HasIndex(x => new { x.StoreId, x.CreatedAtUtc });
            entity.HasIndex(x => new { x.StoreId, x.DeliveryDriverId, x.RevokedAtUtc });
            entity.Property(x => x.TokenHash).HasMaxLength(64).IsRequired();
            entity.Property(x => x.ConcurrencyVersion).HasDefaultValue(0).IsConcurrencyToken();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<DeliveryDriver>()
                .WithMany()
                .HasForeignKey(x => x.DeliveryDriverId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.HasOne<StoreDeliveryDriver>()
                .WithMany()
                .HasForeignKey(x => x.StoreDeliveryDriverId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<DeliveryRouteOrder>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.DeliveryRouteId, x.OrderId }).IsUnique();
            entity.HasIndex(x => new { x.DeliveryRouteId, x.Sequence });
            entity.HasIndex(x => x.OrderId);
            entity.HasOne(x => x.DeliveryRoute)
                .WithMany(x => x.Orders)
                .HasForeignKey(x => x.DeliveryRouteId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Order)
                .WithMany()
                .HasForeignKey(x => x.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<OrderReview>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId).IsUnique();
            entity.HasIndex(x => x.StoreId);
            entity.Property(x => x.Rating).IsRequired();
            entity.Property(x => x.Comment).HasMaxLength(500);
        });

        builder.Entity<OrderItem>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId);
            entity.Property(x => x.ProductName).HasMaxLength(120);
            entity.Property(x => x.UnitPrice).HasPrecision(10, 2);
            entity.Property(x => x.TotalPrice).HasPrecision(10, 2);
            entity.Property(x => x.OptionPricesJson).HasColumnType("text");
            entity.HasOne<Order>()
                .WithMany()
                .HasForeignKey(x => x.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<OrderStatusHistory>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId);
            entity.Property(x => x.Notes).HasMaxLength(500);
            entity.HasOne<Order>()
                .WithMany()
                .HasForeignKey(x => x.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Payment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId).IsUnique();
            entity.Property(x => x.GatewayTransactionId).HasMaxLength(100);
            entity.Property(x => x.GatewayCheckoutUrl).HasMaxLength(500);
            entity.Property(x => x.ExternalReference).HasMaxLength(100);
            entity.Property(x => x.Amount).HasPrecision(10, 2);
            entity.Property(x => x.Attempt).HasDefaultValue(1);
            entity.Property(x => x.RawPayload).HasColumnType("text");
            entity.Property(x => x.ConcurrencyStamp).IsConcurrencyToken().HasDefaultValue(Guid.Empty);
            entity.Property(x => x.MockExpiresAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.MockApprovalAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.MockOutcome).HasMaxLength(20);
            entity.HasOne<Order>()
                .WithOne()
                .HasForeignKey<Payment>(x => x.OrderId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PaymentWebhookEvent>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.Gateway, x.EventKey }).IsUnique();
            entity.Property(x => x.EventKey).HasMaxLength(150);
            entity.Property(x => x.GatewayTransactionId).HasMaxLength(100);
            entity.Property(x => x.Payload).HasColumnType("text");
        });

        builder.Entity<WhatsAppWebhookEvent>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.Provider, x.EventKey }).IsUnique();
            entity.HasIndex(x => x.MessageId);
            entity.HasIndex(x => x.ReceivedAtUtc);
            entity.Property(x => x.Provider).HasMaxLength(30).IsRequired();
            entity.Property(x => x.EventKey).HasMaxLength(200).IsRequired();
            entity.Property(x => x.EventType).HasMaxLength(80).IsRequired();
            entity.Property(x => x.MessageId).HasMaxLength(120);
            entity.Property(x => x.PhoneNumberId).HasMaxLength(40);
            entity.Property(x => x.SenderWaId).HasMaxLength(40);
            entity.Property(x => x.EventTimestamp).HasMaxLength(40);
            entity.Property(x => x.Payload).HasColumnType("text").IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20).IsRequired();
            entity.Property(x => x.ProcessingError).HasMaxLength(1000);
        });

        builder.Entity<PaymentStatusHistory>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.PaymentId);
            entity.HasIndex(x => new { x.PaymentId, x.NewStatus, x.Source });
            entity.Property(x => x.Source).HasMaxLength(80);
            entity.Property(x => x.Notes).HasMaxLength(500);
            entity.Property(x => x.RawPayload).HasColumnType("text");
            entity.HasOne<Payment>()
                .WithMany()
                .HasForeignKey(x => x.PaymentId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Notification>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.RecipientUserId);
            // One notification per (recipient, order, type). Print-agent outages are the exception:
            // they carry no order, so the scope would be "this seller, forever" and the second real
            // outage of the day would be rejected by the constraint. Those alerts dedupe by episode
            // in PrintAgentWatchService instead, so the index skips that type.
            entity.HasIndex(x => new { x.RecipientUserId, x.OrderId, x.Type })
                .IsUnique()
                .HasDatabaseName("IX_Notifications_RecipientUserId_OrderId_Type")
                // Interpolated from the enum: a renumbered NotificationType must not silently point
                // this filter at some other type.
                .HasFilter($"\"Type\" <> {(int)NotificationType.PrintAgentOffline}");
            entity.Property(x => x.Title).HasMaxLength(120);
            entity.Property(x => x.Message).HasMaxLength(500);
        });

        builder.Entity<SellerInboxItem>(entity =>
        {
            entity.HasKey(x => x.Id);
            // A chave determinística (marco da régua ou campanha + destinatário) é o que torna
            // a entrega idempotente; o índice único é o que garante isso entre execuções.
            entity.HasIndex(x => x.OccurrenceKey).IsUnique();
            entity.HasIndex(x => new { x.RecipientUserId, x.IsRead });
            entity.HasIndex(x => new { x.RecipientUserId, x.CreatedAtUtc });
            entity.HasIndex(x => x.AnnouncementId);
            entity.Property(x => x.Title).HasMaxLength(120);
            entity.Property(x => x.Message).HasMaxLength(2000);
            entity.Property(x => x.LinkUrl).HasMaxLength(300);
            entity.Property(x => x.OccurrenceKey).HasMaxLength(200);
            entity.HasOne<PlatformAnnouncement>()
                .WithMany()
                .HasForeignKey(x => x.AnnouncementId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PlatformAnnouncement>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.TargetSellerUserId);
            entity.HasIndex(x => x.CreatedAtUtc);
            entity.Property(x => x.Title).HasMaxLength(120);
            entity.Property(x => x.Message).HasMaxLength(2000);
        });

        builder.Entity<SellerSubscriptionStatus>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.SellerUserId).IsUnique();
            entity.HasIndex(x => x.NextDueDateUtc);
        });

        builder.Entity<SellerSubscription>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.StoreId).IsUnique();
            entity.HasIndex(x => x.SellerUserId).IsUnique();
            entity.Property(x => x.PlanName).HasMaxLength(120);
            entity.Property(x => x.PlanDescriptionSnapshot).HasMaxLength(500);
            entity.Property(x => x.PlanAmount).HasPrecision(10, 2);
            entity.Property(x => x.GatewayCustomerId).HasMaxLength(120);
            entity.Property(x => x.GatewaySubscriptionId).HasMaxLength(120);
            entity.Property(x => x.BillingPeriod).HasDefaultValue(SubscriptionBillingPeriod.Monthly).HasSentinel((SubscriptionBillingPeriod)0);
            entity.Property(x => x.TrialDaysSnapshot).HasDefaultValue(0);
            entity.Property(x => x.AnnualDiscountPercentSnapshot).HasDefaultValue(0);
            entity.Property(x => x.PlanLevelSnapshot).HasDefaultValue(0);
            // 1 a 28: todo mês tem esses dias, então o vencimento nunca precisa ser deslocado
            // para "o último dia do mês".
            entity.ToTable(t => t.HasCheckConstraint(
                "CK_SellerSubscriptions_PreferredDueDay",
                "\"PreferredDueDay\" IS NULL OR (\"PreferredDueDay\" >= 1 AND \"PreferredDueDay\" <= 28)"));
        });

        builder.Entity<SellerPlanSelection>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.UserId).IsUnique();
            entity.HasIndex(x => x.PlanId);
            entity.HasOne<Plan>()
                .WithMany()
                .HasForeignKey(x => x.PlanId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<SellerSubscriptionCharge>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.SellerUserId);
            entity.HasIndex(x => x.DueDateUtc);
            entity.HasIndex(x => x.IdempotencyKey).IsUnique();
            entity.HasIndex(x => new { x.Status, x.DueDateUtc });
            entity.HasIndex(x => x.GatewayPaymentId)
                .IsUnique()
                .HasFilter("\"GatewayPaymentId\" IS NOT NULL");
            entity.Property(x => x.PlanNameSnapshot).HasMaxLength(120);
            entity.Property(x => x.Amount).HasPrecision(10, 2);
            entity.Property(x => x.IdempotencyKey).HasMaxLength(160);
            entity.Property(x => x.Gateway).HasMaxLength(40);
            entity.Property(x => x.GatewayPaymentId).HasMaxLength(120);
            entity.Property(x => x.GatewayPaymentMethodId).HasMaxLength(40);
            entity.Property(x => x.GatewayPaymentTypeId).HasMaxLength(40);
            entity.Property(x => x.GatewayStatus).HasMaxLength(60);
            entity.Property(x => x.GatewayStatusDetail).HasMaxLength(120);
            entity.Property(x => x.TicketUrl).HasMaxLength(500);
            entity.Property(x => x.ConcurrencyStamp)
                .IsConcurrencyToken()
                .HasDefaultValueSql("gen_random_uuid()");
        });

        builder.Entity<SellerSubscriptionChange>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.SubscriptionId);
            entity.HasIndex(x => x.SellerUserId);
            entity.Property(x => x.PreviousPlanName).HasMaxLength(120);
            entity.Property(x => x.NewPlanName).HasMaxLength(120);
            entity.Property(x => x.PreviousPlanAmount).HasPrecision(10, 2);
            entity.Property(x => x.NewPlanAmount).HasPrecision(10, 2);
            entity.Property(x => x.Reason).HasMaxLength(40);
        });

        builder.Entity<SubscriptionGatewayConfiguration>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.PlanId).IsUnique();
            entity.HasOne<Plan>()
                .WithMany()
                .HasForeignKey(x => x.PlanId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.Property(x => x.Provider).HasMaxLength(40);
            entity.Property(x => x.Environment).HasMaxLength(20);
            entity.Property(x => x.ApiBaseUrl).HasMaxLength(500);
            entity.Property(x => x.WebhookUrl).HasMaxLength(500);
            entity.Property(x => x.ApiKeySecretReference).HasMaxLength(300);
            entity.Property(x => x.WebhookSecretReference).HasMaxLength(300);
        });

        builder.Entity<SellerSubscriptionChargeHistory>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.SellerUserId);
            entity.HasIndex(x => x.DueDateUtc);
            entity.HasIndex(x => x.GatewayChargeId).IsUnique();
            entity.Property(x => x.GatewayChargeId).HasMaxLength(120);
            entity.Property(x => x.ExternalReference).HasMaxLength(120);
            entity.Property(x => x.GatewayStatus).HasMaxLength(50);
            entity.Property(x => x.Amount).HasPrecision(10, 2);
            entity.Property(x => x.RawPayload).HasColumnType("text");
            entity.Property(x => x.BillingPeriodStartUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.BillingPeriodEndUtc).HasColumnType("timestamp with time zone");
        });

        builder.Entity<SubscriptionWebhookEvent>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.EventKey).IsUnique();
            entity.HasIndex(x => x.SellerUserId);
            entity.Property(x => x.EventKey).HasMaxLength(200);
            entity.Property(x => x.EventType).HasMaxLength(80);
            entity.Property(x => x.ExternalReference).HasMaxLength(120);
            entity.Property(x => x.Payload).HasColumnType("text");
        });

        builder.Entity<ProductCategory>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.Name }).IsUnique();
            entity.Property(x => x.Name).HasMaxLength(80);
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Product>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.StoreId);
            entity.HasIndex(x => x.CategoryId);
            entity.Property(x => x.Name).HasMaxLength(120);
            entity.Property(x => x.Description).HasMaxLength(500);
            entity.Property(x => x.Price).HasPrecision(10, 2);
            entity.Property(x => x.ImageUrl).HasMaxLength(500);
            entity.Property(x => x.StockQuantity).HasDefaultValue(0);
            entity.Property(x => x.SaleMode).HasMaxLength(20).HasDefaultValue("single");
            entity.Property(x => x.SpecialClassification)
                .HasConversion<string>()
                .HasMaxLength(20);
            entity.HasOne(x => x.WeightConfig)
                .WithOne()
                .HasForeignKey<ProductWeightConfig>(x => x.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<ProductCategory>()
                .WithMany()
                .HasForeignKey(x => x.CategoryId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<StoreAdditionalGroup>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.Name }).IsUnique();
            entity.Property(x => x.Name).HasMaxLength(80).IsRequired();
            entity.HasOne(x => x.Store)
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreCustomer>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.CustomerUserId }).IsUnique();
            entity.HasOne<Store>().WithMany().HasForeignKey(x => x.StoreId).OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<IdentityUser<Guid>>().WithMany().HasForeignKey(x => x.CustomerUserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<StoreAdditional>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.GroupId, x.Name }).IsUnique();
            entity.Property(x => x.Name).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(300);
            entity.Property(x => x.Price).HasPrecision(10, 2);
            entity.HasOne(x => x.Store)
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Group)
                .WithMany(x => x.Additionals)
                .HasForeignKey(x => x.GroupId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<ProductAdditionalAssignment>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.ProductId, x.AdditionalId }).IsUnique();
            entity.HasOne(x => x.Product)
                .WithMany(x => x.AdditionalAssignments)
                .HasForeignKey(x => x.ProductId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.Additional)
                .WithMany(x => x.ProductAssignments)
                .HasForeignKey(x => x.AdditionalId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<ProductAdditional>(entity =>
        {
            entity.HasOne(x => x.StoreAdditional)
                .WithMany()
                .HasForeignKey(x => x.StoreAdditionalId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<ProductWeightConfig>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.ProductId).IsUnique();
            entity.Property(x => x.PricePerKg).HasPrecision(10, 2);
        });

        builder.Entity<ProductVariation>(entity =>
        {
            entity.Property(x => x.Description).HasMaxLength(150);
        });

        builder.Entity<ProductOptionGroup>(entity =>
        {
            entity.HasOne(x => x.Template)
                .WithMany()
                .HasForeignKey(x => x.TemplateId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<ProductOptionGroupTemplate>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.Name });
            entity.Property(x => x.Name).HasMaxLength(80).IsRequired();
            entity.Property(x => x.ChoiceType).HasMaxLength(20).HasDefaultValue("single");
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ProductOptionItemTemplate>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Price).HasPrecision(10, 2);
            entity.HasOne(x => x.Group)
                .WithMany(x => x.Items)
                .HasForeignKey(x => x.GroupId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<SystemParameter>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.Key).IsUnique();
            entity.Property(x => x.Key).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Value).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(500);
            entity.Property(x => x.Group).HasMaxLength(100);
            entity.Property(x => x.Type)
                .HasConversion<string>()
                .HasMaxLength(20);
        });

        builder.Entity<StorePaymentGatewayConfig>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.StoreId, x.Gateway }).IsUnique();
            entity.Property(x => x.EncryptedAccessToken).HasMaxLength(500);
            entity.Property(x => x.EncryptedNotificationUrl).HasMaxLength(500);
            entity.Property(x => x.Environment).HasMaxLength(20).HasDefaultValue("Sandbox");
            entity.Property(x => x.Gateway).HasConversion<int>();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<PaymentGatewayTransactionLog>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.OrderId);
            entity.HasIndex(x => x.StoreId);
            entity.HasIndex(x => x.PaymentId);
            entity.Property(x => x.Action).HasMaxLength(80);
            entity.Property(x => x.CorrelationId).HasMaxLength(100);
            entity.Property(x => x.ErrorMessage).HasMaxLength(500);
            entity.Property(x => x.Gateway).HasConversion<int>();
            entity.HasOne<Store>()
                .WithMany()
                .HasForeignKey(x => x.StoreId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<LandingPageContent>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => new { x.Section, x.Key }).IsUnique();
            entity.Property(x => x.Section).HasMaxLength(80).IsRequired();
            entity.Property(x => x.Key).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Value).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(500);
        });

        builder.Entity<DeliveryNeighborhood>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Neighborhood).HasMaxLength(150).IsRequired();
            entity.Property(x => x.DisplayName).HasMaxLength(150);
            entity.Property(x => x.City).HasMaxLength(255).IsRequired();
            entity.Property(x => x.NormalizedName).HasMaxLength(255).IsRequired();
            entity.Property(x => x.CityId).IsRequired(false);
            entity.Property(x => x.OsmId).HasMaxLength(50);
            entity.Property(x => x.OsmType).HasMaxLength(30);
            entity.Property(x => x.PlaceType).HasMaxLength(50);
            entity.Property(x => x.Boundary).HasMaxLength(50);
            entity.Property(x => x.AdminLevel).HasMaxLength(10);
            entity.Property(x => x.Source).HasMaxLength(50);
            // Provenance/coordinate contract (CNEFE import). The default keeps legacy rows valid
            // without inventing a coordinate.
            entity.Property(x => x.Kind).HasMaxLength(20).IsRequired().HasDefaultValue("legacy");
            entity.Property(x => x.CoordinateMethod).HasMaxLength(40);
            entity.Property(x => x.CoordinatePointCount).HasDefaultValue(0);
            entity.Property(x => x.CoordinateSourceVersion).HasMaxLength(64);
            entity.Property(x => x.CoordinateCalculatedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.CoordinateStatus).HasMaxLength(20).IsRequired().HasDefaultValue("pending");
            entity.Property(x => x.RepresentativeMethod).HasMaxLength(40);
            entity.Property(x => x.LocalityType).HasMaxLength(30);
            entity.HasIndex(x => new { x.CityId, x.NormalizedName }).IsUnique().HasFilter("\"CityId\" IS NOT NULL");
            entity.HasIndex(x => new { x.CityId, x.IsActive });
            entity.HasIndex(x => new { x.CityId, x.Kind });
            entity.HasOne(x => x.CityEntity)
                .WithMany()
                .HasForeignKey(x => x.CityId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<City>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(255).IsRequired();
            entity.Property(x => x.Uf).HasMaxLength(2).IsRequired();
            entity.Property(x => x.IbgeCode).HasMaxLength(20);
            entity.Property(x => x.NormalizedName).HasMaxLength(255).IsRequired().HasDefaultValue(string.Empty);
            entity.Property(x => x.Source).HasMaxLength(30).IsRequired().HasDefaultValue("openstreetmap");
            entity.Property(x => x.SourceVersion).HasMaxLength(64);
            entity.Property(x => x.CoordinateMethod).HasMaxLength(40);
            entity.Property(x => x.OsmId).HasMaxLength(50);
            entity.Property(x => x.OsmAreaId).HasMaxLength(50);
            entity.HasIndex(x => new { x.Uf, x.IbgeCode }).IsUnique().HasFilter("\"IbgeCode\" IS NOT NULL");
            entity.HasIndex(x => new { x.Name, x.Uf }).IsUnique();
            // Non-unique on purpose: legacy duplicate names must not block startup. Conflicts are
            // reported for curation before a unique index is attempted.
            entity.HasIndex(x => new { x.Uf, x.NormalizedName });
        });

        builder.Entity<DeliveryStreet>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(255).IsRequired();
            entity.Property(x => x.NormalizedName).HasMaxLength(255).IsRequired();
            entity.Property(x => x.StreetType).HasMaxLength(40);
            entity.Property(x => x.StreetTitle).HasMaxLength(80);
            entity.Property(x => x.CoordinateMethod).HasMaxLength(40);
            entity.Property(x => x.Source).HasMaxLength(30).IsRequired();
            entity.Property(x => x.SourceVersion).HasMaxLength(64).IsRequired();
            entity.Property(x => x.AddressPointCount).HasDefaultValue(0);
            entity.HasIndex(x => x.NormalizedName);
            entity.HasIndex(x => x.NeighborhoodId);
            entity.HasIndex(x => new { x.CityId, x.NeighborhoodId, x.NormalizedName })
                .IsUnique()
                .HasFilter("\"NeighborhoodId\" IS NOT NULL");
            entity.HasIndex(x => new { x.CityId, x.NormalizedName })
                .IsUnique()
                .HasFilter("\"NeighborhoodId\" IS NULL")
                .HasDatabaseName("UX_DeliveryStreets_City_NullNeighborhood_NormalizedName");
            entity.HasOne(x => x.CityEntity)
                .WithMany()
                .HasForeignKey(x => x.CityId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(x => x.NeighborhoodEntity)
                .WithMany()
                .HasForeignKey(x => x.NeighborhoodId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<DeliveryStreetZipCode>(entity =>
        {
            entity.HasKey(x => new { x.StreetId, x.ZipCode });
            entity.Property(x => x.ZipCode).HasMaxLength(8).IsFixedLength().IsRequired();
            entity.Property(x => x.Source).HasMaxLength(30).IsRequired();
            entity.Property(x => x.SourceVersion).HasMaxLength(64).IsRequired();
            entity.ToTable(t => t.HasCheckConstraint(
                "CK_DeliveryStreetZipCodes_ZipCode",
                "\"ZipCode\" ~ '^[0-9]{8}$'"));
            entity.HasIndex(x => x.ZipCode);
            entity.HasIndex(x => x.StreetId)
                .IsUnique()
                .HasFilter("\"IsPrimary\"")
                .HasDatabaseName("UX_DeliveryStreetZipCodes_Street_Primary");
            entity.HasOne(x => x.Street)
                .WithMany()
                .HasForeignKey(x => x.StreetId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ImportRun>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.SourceName).HasMaxLength(40).IsRequired();
            entity.Property(x => x.SourceVersion).HasMaxLength(64).IsRequired();
            entity.Property(x => x.SourceChecksum).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Uf).HasMaxLength(2);
            entity.Property(x => x.Status).HasMaxLength(20).IsRequired();
            entity.Property(x => x.Metadata).HasColumnType("jsonb").IsRequired().HasDefaultValueSql("'{}'::jsonb");
            entity.Property(x => x.StartedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.FinishedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.RollbackReason).HasMaxLength(500);
            entity.HasIndex(x => new { x.SourceName, x.SourceVersion, x.SourceChecksum, x.Uf, x.StartedAtUtc });
            entity.HasIndex(x => x.Status);
        });

        builder.Entity<ImportError>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Id).UseIdentityAlwaysColumn();
            entity.Property(x => x.Uf).HasMaxLength(2);
            entity.Property(x => x.SourceTable).HasMaxLength(120).IsRequired();
            entity.Property(x => x.SourceRowId).HasMaxLength(120);
            entity.Property(x => x.Field).HasMaxLength(80);
            entity.Property(x => x.Code).HasMaxLength(40).IsRequired();
            entity.Property(x => x.Message).IsRequired();
            entity.Property(x => x.CreatedAtUtc).HasColumnType("timestamp with time zone");
            entity.HasIndex(x => new { x.RunId, x.Code });
            entity.HasIndex(x => x.Uf);
            entity.HasOne(x => x.Run)
                .WithMany()
                .HasForeignKey(x => x.RunId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ImportDataset>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.Property(x => x.SourceVersion).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Uf).HasMaxLength(2).IsRequired();
            entity.Property(x => x.ActivatedAtUtc).HasColumnType("timestamp with time zone");
            entity.Property(x => x.DeactivatedAtUtc).HasColumnType("timestamp with time zone");
            entity.HasIndex(x => new { x.SourceVersion, x.Uf }).IsUnique();
            entity.HasIndex(x => x.Uf)
                .IsUnique()
                .HasFilter("\"IsActive\"")
                .HasDatabaseName("UX_ImportDatasets_Active_Uf");
            entity.HasOne(x => x.Run)
                .WithMany()
                .HasForeignKey(x => x.RunId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        builder.Entity<PrinterPreset>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.AdapterId);
            entity.Property(x => x.Name).HasMaxLength(120).IsRequired();
            entity.Property(x => x.Manufacturer).HasMaxLength(80).IsRequired();
            entity.Property(x => x.ConnectionType).HasMaxLength(30).IsRequired();
            entity.Property(x => x.PaperWidth).HasMaxLength(10).IsRequired();
            entity.Property(x => x.CommandSet).HasMaxLength(20).IsRequired();
            entity.Property(x => x.AdapterId).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Description).HasMaxLength(500);

            entity.HasData(
                new
                {
                    Id = new Guid("c1000000-0000-0000-0000-000000000001"),
                    Name = "Mini Thermal Printer TC-163",
                    Manufacturer = "Havendo",
                    ConnectionType = "android-bluetooth",
                    PaperWidth = "58mm",
                    CommandSet = "esc-pos",
                    AdapterId = "escpos-bluetooth",
                    Description = "Impressora termica chinesa compacta 58mm. Bluetooth classico (SPP) via app Android/Capacitor.",
                    IsActive = true,
                    CreatedAtUtc = new DateTime(2026, 7, 30, 0, 0, 0, DateTimeKind.Utc)
                },
                new
                {
                    Id = new Guid("c1000000-0000-0000-0000-000000000002"),
                    Name = "ESC/POS 58mm generica",
                    Manufacturer = "Generica",
                    ConnectionType = "android-bluetooth",
                    PaperWidth = "58mm",
                    CommandSet = "esc-pos",
                    AdapterId = "escpos-bluetooth",
                    Description = "Modelo base para impressoras termicas 58mm compativeis com ESC/POS.",
                    IsActive = true,
                    CreatedAtUtc = new DateTime(2026, 7, 30, 0, 0, 0, DateTimeKind.Utc)
                },
                new
                {
                    Id = new Guid("c1000000-0000-0000-0000-000000000003"),
                    Name = "ESC/POS 80mm generica",
                    Manufacturer = "Generica",
                    ConnectionType = "android-bluetooth",
                    PaperWidth = "80mm",
                    CommandSet = "esc-pos",
                    AdapterId = "escpos-bluetooth",
                    Description = "Modelo base para impressoras termicas 80mm compativeis com ESC/POS.",
                    IsActive = true,
                    CreatedAtUtc = new DateTime(2026, 7, 30, 0, 0, 0, DateTimeKind.Utc)
                },
                new
                {
                    Id = new Guid("c1000000-0000-0000-0000-000000000004"),
                    Name = "Impressora do navegador",
                    Manufacturer = "Sistema",
                    ConnectionType = "browser-print",
                    PaperWidth = "80mm",
                    CommandSet = "browser",
                    AdapterId = "browser-print",
                    Description = "Usa a janela de impressao do navegador. Dispensa hardware dedicado.",
                    IsActive = true,
                    CreatedAtUtc = new DateTime(2026, 7, 30, 0, 0, 0, DateTimeKind.Utc)
                },
                new
                {
                    Id = new Guid("c1000000-0000-0000-0000-000000000005"),
                    Name = "ESC/POS Wi-Fi 58mm",
                    Manufacturer = "Generica",
                    ConnectionType = "wifi",
                    PaperWidth = "58mm",
                    CommandSet = "esc-pos",
                    AdapterId = "wifi-escpos",
                    Description = "Impressora termica 58mm via Wi-Fi (rede local). Mesmos comandos ESC/POS, conexao por IP. Funciona em Android, iOS, Windows e macOS.",
                    IsActive = true,
                    CreatedAtUtc = new DateTime(2026, 7, 30, 0, 0, 0, DateTimeKind.Utc)
                }
            );
        });

        builder.Entity<StorePrinterConfig>(entity =>
        {
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.StoreId).IsUnique();
            entity.Property(x => x.PrinterName).HasMaxLength(120);
            // Nullable: rows saved before the seller could choose a transport leave it empty and the
            // client keeps deriving the connection type from the preset.
            entity.Property(x => x.ConnectionType).HasMaxLength(30);
            // Who consumes a job created from this config. `browser` is the historical behaviour and
            // the database default, so stores that never paired a phone keep printing on the
            // dashboard. `ValueGeneratedNever` keeps EF from letting the default override a stored
            // `browser`/`server-agent` value on updates.
            entity.Property(x => x.DeliveryMode).HasMaxLength(20).HasDefaultValue("browser").ValueGeneratedNever();
            entity.Property(x => x.MacAddress).HasMaxLength(50);
            entity.Property(x => x.WifiIpAddress).HasMaxLength(45);
            entity.Property(x => x.ItemPriceLayout).HasMaxLength(20).HasDefaultValue("auto");
            entity.Property(x => x.PaperWidth).HasMaxLength(10).HasDefaultValue("58mm");
            entity.Property(x => x.PrinterCatalogId).HasMaxLength(80);
            entity.Property(x => x.FooterText).HasMaxLength(200);
            // The migration created these columns with these defaults so existing stores kept their
            // receipt. They must be declared on the model too, or the next `migrations add` reads the
            // snapshot as "no default" and emits an AlterColumn that drops it from the database.
            // `ValueGeneratedNever` is required on the bools: without it EF treats `false` as "not
            // set" on insert and lets the database default win — silently re-enabling a receipt
            // line the seller turned off. With it, EF always writes the value and the default only
            // backfills rows the migration found without the column.
            entity.Property(x => x.WifiPort).HasDefaultValue(9100).ValueGeneratedNever();
            entity.Property(x => x.PrintPhoneNumber).HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(x => x.PrintAddress).HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(x => x.PrintOrderNotes).HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(x => x.PrintDeliveryDriver).HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(x => x.PrintItemOptions).HasDefaultValue(true).ValueGeneratedNever();
        });

        builder.ApplyConfiguration(new AdminStoreAccessContextConfiguration());
        builder.ApplyConfiguration(new OutboxMessageConfiguration());
        builder.ApplyConfiguration(new OutboxHandlerDeliveryConfiguration());
        builder.ApplyConfiguration(new OrderPrintJobConfiguration());
        builder.ApplyConfiguration(new PrintAgentDeviceConfiguration());
        builder.ApplyConfiguration(new PrintAgentPairingCodeConfiguration());

        builder.Entity<OutboxDelivery>(entity =>
        {
            entity.ToTable("OutboxDeliveries");
            entity.HasKey(x => x.Id);
            entity.HasIndex(x => x.DeliveryKey).IsUnique();
            entity.HasIndex(x => x.OutboxMessageId);
            entity.Property(x => x.DeliveryKey).HasMaxLength(300).IsRequired();
            entity.Property(x => x.HandlerType).HasMaxLength(120).IsRequired();
            entity.Property(x => x.ProviderMessageId).HasMaxLength(200);
        });
    }
}



