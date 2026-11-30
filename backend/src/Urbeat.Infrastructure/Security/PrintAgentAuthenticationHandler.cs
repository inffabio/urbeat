using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Urbeat.Application.Interfaces;
using Urbeat.Application.Security;
using Urbeat.Infrastructure.Persistence;

namespace Urbeat.Infrastructure.Security;

/// <summary>
/// Authenticates a paired Android print agent by its opaque bearer token.
///
/// The token is a server-issued random value nobody signs, so it is looked up by digest rather than
/// validated statelessly: revoking the device row takes effect on the next request. The store and
/// device id come from the database row and are never read from the request, so a compromised phone
/// can only ever act on the store it was paired with.
/// </summary>
public sealed class PrintAgentAuthenticationHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string HeaderName = "Authorization";
    public const string BearerPrefix = "Bearer ";

    private readonly ApplicationDbContext _dbContext;
    private readonly ITokenHasher _tokenHasher;

    public PrintAgentAuthenticationHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        ApplicationDbContext dbContext,
        ITokenHasher tokenHasher)
        : base(options, logger, encoder)
    {
        _dbContext = dbContext;
        _tokenHasher = tokenHasher;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header = Request.Headers[HeaderName].ToString().Trim();

        // No credentials at all is not a failure: the challenge decides what the client sees. A
        // malformed or unknown credential is a failure, so the endpoint answers 401 rather than 403.
        if (!header.StartsWith(BearerPrefix, StringComparison.OrdinalIgnoreCase))
        {
            return AuthenticateResult.NoResult();
        }

        var token = header[BearerPrefix.Length..].Trim();
        if (token.Length is < 32 or > 128)
        {
            return AuthenticateResult.Fail("Invalid print agent token.");
        }

        var tokenHash = _tokenHasher.Hash(token);

        var device = await _dbContext.PrintAgentDevices
            .AsNoTracking()
            .Where(candidate => candidate.TokenHash == tokenHash && candidate.RevokedAtUtc == null)
            .Select(candidate => new { candidate.Id, candidate.StoreId, candidate.Name })
            .FirstOrDefaultAsync(Context.RequestAborted);

        if (device is null)
        {
            return AuthenticateResult.Fail("Unknown or revoked print agent device.");
        }

        var identity = new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, device.Id.ToString()),
                new Claim(ClaimTypes.Name, device.Name),
                new Claim(PrintAgentAuthentication.StoreIdClaim, device.StoreId.ToString())
            ],
            Scheme.Name);

        var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme.Name);
        return AuthenticateResult.Success(ticket);
    }
}
