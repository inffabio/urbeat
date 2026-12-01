namespace Urbeat.Application.DTOs;

/// <summary>Forma de pagamento aceita na cobrança da assinatura.</summary>
public enum SubscriptionPaymentMethod
{
    /// <summary>PIX: o gateway devolve QR Code/copia-e-cola e o lojista paga no app do banco.</summary>
    Pix = 1,

    /// <summary>Cartão de crédito: o navegador tokeniza via Payment Brick e o backend cobra.</summary>
    CreditCard = 2
}
