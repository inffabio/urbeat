using Urbeat.Application.Dtos;
using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Urbeat.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Urbeat.Infrastructure.Services;

public sealed class PrinterConfigService : IPrinterConfigService
{
    private readonly ApplicationDbContext _context;

    public PrinterConfigService(ApplicationDbContext context)
    {
        _context = context;
    }

    public async Task<List<PrinterPresetResponseDto>> GetPresetsAsync(CancellationToken cancellationToken)
    {
        return await _context.PrinterPresets
            .Where(x => x.IsActive)
            .OrderBy(x => x.Name)
            .Select(x => new PrinterPresetResponseDto
            {
                Id = x.Id,
                Name = x.Name,
                Manufacturer = x.Manufacturer,
                ConnectionType = x.ConnectionType,
                PaperWidth = x.PaperWidth,
                CommandSet = x.CommandSet,
                AdapterId = x.AdapterId,
                Description = x.Description,
                IsActive = x.IsActive,
            })
            .ToListAsync(cancellationToken);
    }

    public async Task<StorePrinterConfigResponseDto?> GetStoreConfigAsync(Guid sellerUserId, CancellationToken cancellationToken)
    {
        var storeId = await _context.Stores
            .Where(s => s.OwnerUserId == sellerUserId)
            .Select(s => (Guid?)s.Id)
            .FirstOrDefaultAsync(cancellationToken);

        if (storeId is null) return null;

        var entity = await _context.StorePrinterConfigs
            .FirstOrDefaultAsync(x => x.StoreId == storeId.Value, cancellationToken);

        if (entity is null) return null;

        return MapToResponse(entity);
    }

    public async Task<StorePrinterConfigResponseDto> SaveStoreConfigAsync(Guid sellerUserId, StorePrinterConfigRequestDto request, CancellationToken cancellationToken)
    {
        var storeId = await _context.Stores
            .Where(s => s.OwnerUserId == sellerUserId)
            .Select(s => s.Id)
            .FirstOrDefaultAsync(cancellationToken);

        var entity = await _context.StorePrinterConfigs
            .FirstOrDefaultAsync(x => x.StoreId == storeId, cancellationToken);

        if (entity is null)
        {
            entity = new StorePrinterConfig { StoreId = storeId };
            _context.StorePrinterConfigs.Add(entity);
        }
        else
        {
            entity.MarkAsUpdated();
        }

        entity.PrinterPresetId = request.PrinterPresetId;
        entity.PrinterName = request.PrinterName;
        // An empty string means "no explicit choice" — the same as omitting the field. The DTO's
        // [RegularExpression] lets "" through (it only guards non-empty values), so it is folded to
        // null here instead of being stored as a transport the clients do not know. Whitespace never
        // gets this far: the regex rejects it as a value outside the catalogue.
        entity.ConnectionType = string.IsNullOrEmpty(request.ConnectionType) ? null : request.ConnectionType;
        entity.DeliveryMode = request.DeliveryMode;
        entity.MacAddress = request.MacAddress;
        entity.WifiIpAddress = request.WifiIpAddress;
        entity.WifiPort = request.WifiPort;
        entity.Copies = request.Copies;
        entity.AutoPrint = request.AutoPrint;
        entity.AutoCut = request.AutoCut;
        entity.PrintKitchenCopy = request.PrintKitchenCopy;
        entity.PrintCounterCopy = request.PrintCounterCopy;
        entity.PrintCustomerReceipt = request.PrintCustomerReceipt;
        entity.PrintLogo = request.PrintLogo;
        entity.HighlightOrderNumber = request.HighlightOrderNumber;
        entity.PrintPhoneNumber = request.PrintPhoneNumber;
        entity.PrintAddress = request.PrintAddress;
        entity.PrintOrderNotes = request.PrintOrderNotes;
        entity.PrintDeliveryDriver = request.PrintDeliveryDriver;
        entity.PrintItemOptions = request.PrintItemOptions;
        entity.ItemPriceLayout = request.ItemPriceLayout;
        entity.PaperWidth = request.PaperWidth;
        entity.PrinterCatalogId = request.PrinterCatalogId;
        entity.FooterText = request.FooterText;

        await _context.SaveChangesAsync(cancellationToken);

        return MapToResponse(entity);
    }

    private static StorePrinterConfigResponseDto MapToResponse(StorePrinterConfig entity)
    {
        return new StorePrinterConfigResponseDto
        {
            Id = entity.Id,
            StoreId = entity.StoreId,
            PrinterPresetId = entity.PrinterPresetId,
            PrinterName = entity.PrinterName,
            ConnectionType = entity.ConnectionType,
            DeliveryMode = entity.DeliveryMode,
            MacAddress = entity.MacAddress,
            WifiIpAddress = entity.WifiIpAddress,
            WifiPort = entity.WifiPort,
            Copies = entity.Copies,
            AutoPrint = entity.AutoPrint,
            AutoCut = entity.AutoCut,
            PrintKitchenCopy = entity.PrintKitchenCopy,
            PrintCounterCopy = entity.PrintCounterCopy,
            PrintCustomerReceipt = entity.PrintCustomerReceipt,
            PrintLogo = entity.PrintLogo,
            HighlightOrderNumber = entity.HighlightOrderNumber,
            PrintPhoneNumber = entity.PrintPhoneNumber,
            PrintAddress = entity.PrintAddress,
            PrintOrderNotes = entity.PrintOrderNotes,
            PrintDeliveryDriver = entity.PrintDeliveryDriver,
            PrintItemOptions = entity.PrintItemOptions,
            ItemPriceLayout = entity.ItemPriceLayout,
            PaperWidth = entity.PaperWidth,
            PrinterCatalogId = entity.PrinterCatalogId,
            FooterText = entity.FooterText,
        };
    }
}
