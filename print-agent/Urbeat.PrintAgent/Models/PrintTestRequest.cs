namespace Urbeat.PrintAgent.Models;

public sealed class PrintTestRequest
{
    public string PrinterName { get; set; } = string.Empty;

    public string PrinterProfile { get; set; } = "pos-58";

    /// <summary>
    /// Paper width selected in the dashboard. It is authoritative for the ticket layout whenever it
    /// carries a recognized width ("58mm" or "80mm"); the printer profile is the fallback, matching
    /// <see cref="PrintOrderRequest.PaperWidth"/>.
    /// </summary>
    public string? PaperWidth { get; set; }

    public bool AutoCut { get; set; }

    public int Copies { get; set; } = 1;

    public string? FooterText { get; set; }

    public string Message { get; set; } = "Teste de impressao Urbeat";
}
