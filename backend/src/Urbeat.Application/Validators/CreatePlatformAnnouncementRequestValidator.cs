using FluentValidation;
using Urbeat.Application.DTOs;
using Urbeat.Domain.Entities;

namespace Urbeat.Application.Validators;

/// <summary>
/// Um comunicado vai para todos os lojistas e não tem como ser recolhido. Título, mensagem e
/// público são validados antes de qualquer entrega ser enfileirada.
/// </summary>
public sealed class CreatePlatformAnnouncementRequestValidator
    : AbstractValidator<CreatePlatformAnnouncementRequest>
{
    public const int MaximumTitleLength = 120;
    public const int MaximumMessageLength = 2000;

    public CreatePlatformAnnouncementRequestValidator()
    {
        RuleFor(x => x.Title)
            .Cascade(CascadeMode.Stop)
            .NotEmpty()
                .WithMessage("Informe o título do comunicado.")
            .MaximumLength(MaximumTitleLength)
                .WithMessage($"O título deve ter no máximo {MaximumTitleLength} caracteres.");

        RuleFor(x => x.Message)
            .Cascade(CascadeMode.Stop)
            .NotEmpty()
                .WithMessage("Informe a mensagem do comunicado.")
            .MaximumLength(MaximumMessageLength)
                .WithMessage($"A mensagem deve ter no máximo {MaximumMessageLength} caracteres.");

        RuleFor(x => x.Channel)
            .IsInEnum()
            .WithMessage("Canal inválido. Use InApp, Email ou Both.");

        RuleFor(x => x.Audience)
            .IsInEnum()
            .WithMessage("Público inválido. Use todos os lojistas ou um lojista específico.");

        RuleFor(x => x.TargetSellerUserId)
            .NotEmpty()
                .WithMessage("Selecione o lojista que receberá o comunicado.")
            .When(x => x.Audience == AnnouncementAudience.SpecificSeller);
    }
}
