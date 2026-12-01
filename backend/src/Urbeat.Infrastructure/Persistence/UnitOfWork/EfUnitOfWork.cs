using Urbeat.Application.Interfaces;
using Urbeat.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Urbeat.Infrastructure.Persistence.UnitOfWork;

public sealed class EfUnitOfWork : IEfUnitOfWork
{
    private readonly ApplicationDbContext _dbContext;

    public EfUnitOfWork(ApplicationDbContext dbContext)
    {
        _dbContext = dbContext;
    }

    public Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        // Quem decidiu mudar a cobrança foi esta execução: renovar o token aqui faz uma gravação
        // paralela (webhook irmão, resposta síncrona) ser detectada em vez de sobrescrever a
        // decisão em silêncio. A renovação vale para toda alteração da linha, inclusive as que
        // mexem só em status/QR — a proteção é sobre a linha, não sobre quem alterou o campo.
        // Linha com carimbo vazio (semeada antes da coluna existir) fica intacta no primeiro save.
        foreach (var entry in _dbContext.ChangeTracker.Entries<SellerSubscriptionCharge>())
        {
            if (entry.State != EntityState.Modified)
            {
                continue;
            }

            if (entry.Entity.ConcurrencyStamp != Guid.Empty)
            {
                entry.Entity.ConcurrencyStamp = Guid.CreateVersion7();
            }
        }

        return _dbContext.SaveChangesAsync(cancellationToken);
    }
}
