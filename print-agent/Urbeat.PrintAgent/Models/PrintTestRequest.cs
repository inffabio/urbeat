namespace Urbeat.PrintAgent.Models;

public sealed class PrintTestRequest
{
    public string PrinterName { get; set; } = string.Empty;

    public string PrinterProfile { get; set; } = "pos-58";

    /// <summary>
    /// Sent by the dashboard but not authoritative: the printer profile decides paper width and
    /// auto-cut support.
    /// </summary>
    public string PaperWidth { get; set; } = "58mm";

    public bool AutoCut { get; set; }

    public int Copies { get; set; } = 1;

    public string? FooterText { get; set; }

    public string Message { get; set; } = "Teste de impressao Urbeat";
}
