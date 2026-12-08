namespace Urbeat.Domain.Entities;

/// <summary>Durable last allocated order-code sequence for a store.</summary>
public sealed class StoreOrderCodeCounter
{
    public Guid StoreId { get; set; }

    public int LastSequence { get; set; }
}
