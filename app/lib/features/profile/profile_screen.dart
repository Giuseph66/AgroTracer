import 'package:flutter/material.dart';

import '../../core/auth/auth_session.dart';
import '../../core/services.dart';
import '../../core/theme/tokens.dart';
import '../../core/voice/voice.dart';
import '../../core/widgets/adaptive.dart';
import '../../core/widgets/common.dart';
import '../../core/widgets/guided.dart';
import '../auth/login_widgets.dart';
import '../auth/new_password_screen.dart';
import '../settings/logout_screen.dart';
import 'profile_edit_screen.dart';
import 'profile_problem.dart';
import 'profile_words.dart';

void openProfile(BuildContext context) => Navigator.of(
  context,
).push(MaterialPageRoute<void>(builder: (_) => const ProfileScreen()));

/// "Meu perfil": quem a pessoa é aqui e o pouco que ela mesma pode mudar.
/// Sem internet mostra o que o aparelho sabe; mudar, só com a base.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  /// A conta tem senha? Nulo = ainda não se sabe.
  bool? _canChange;

  /// Por que não se soube.
  ProfileProblem? _problem;
  bool _checked = false;
  bool _asked = false;
  final _why = GlobalKey();

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_asked) return;
    _asked = true;
    _check();
  }

  Future<void> _check() async {
    final answer = await Services.of(context).auth.canChangePassword();
    if (!mounted) return;
    setState(() {
      _canChange = answer.can;
      _problem = answer.problem;
      _checked = true;
    });
  }

  Future<void> _changePassword() async {
    if (_canChange == null) await _check();
    if (!mounted) return;
    final problem = _problem;
    if (problem != null) {
      // Diz por que não abriu, na voz e na tela.
      final services = Services.of(context);
      services.voice.announce(profileProblemWords(problem).message);
      final card = _why.currentContext;
      if (card != null && card.mounted) {
        await Scrollable.ensureVisible(card);
      }
      return;
    }
    if (_canChange != true) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => const NewPasswordScreen(voluntary: true),
      ),
    );
  }

  Future<void> _edit(Widget screen) async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => screen));
    // Voltando com sinal, o aviso de "sem internet" some.
    if (mounted && _canChange == null) await _check();
  }

  @override
  Widget build(BuildContext context) {
    final auth = Services.of(context).auth;
    return ListenableBuilder(
      listenable: auth,
      builder: (context, _) {
        // A sessão caiu com o perfil aberto: não há de quem mostrar nada.
        if (!auth.isAuthenticated) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) {
              Navigator.of(context).popUntil((route) => route.isFirst);
            }
          });
          return Scaffold(backgroundColor: TaColors.paperDim);
        }
        final identity = auth.identity;
        final name = identity.actorName.isEmpty
            ? 'Sem nome'
            : identity.actorName;
        final roles = roleWords(auth.roles);
        final phone = auth.phone;
        final email = auth.email;
        // Fazenda parada vale mais que o motivo da última pergunta.
        final problem = auth.suspended ? ProfileProblem.suspended : _problem;
        final why = problem == null ? null : profileProblemWords(problem);
        final speech = [
          'Meu perfil',
          name,
          ...roles,
          identity.propertyName,
          ?why?.message,
        ].where((part) => part.isNotEmpty).join('. ');

        return AutoSpeak(
          text: speech,
          child: Scaffold(
            appBar: guidedAppBar(context, title: 'Meu perfil', speech: speech),
            body: SafeArea(
              top: false,
              child: ListView(
                padding: const EdgeInsets.all(TaSpace.md),
                children: [
                  GuidedWidth(
                    child: GuidedSplit(
                      lead: [
                        _Identity(
                          name: name,
                          lines: [
                            ...roles,
                            if (identity.propertyName.isNotEmpty)
                              identity.propertyName,
                          ],
                        ),
                        const SizedBox(height: TaSpace.md),
                        TaCard(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            spacing: TaSpace.sm,
                            children: [
                              if (phone != null)
                                KnownFact(
                                  icon: Icons.phone,
                                  label: 'Telefone',
                                  value: formatPhone(phone),
                                ),
                              if (email != null)
                                KnownFact(
                                  icon: Icons.mail_outline,
                                  label: 'E-mail',
                                  value: email,
                                )
                              else
                                const KnownFact(
                                  icon: Icons.dialpad,
                                  label: 'Para entrar',
                                  value: 'Entra com código',
                                ),
                            ],
                          ),
                        ),
                      ],
                      body: [
                        if (!isWideScreen(context))
                          const SizedBox(height: TaSpace.md),
                        if (why != null) ...[
                          LoginNotice(
                            key: _why,
                            icon: why.icon,
                            message: why.message,
                            // Sem internet não é erro (AGENTS §2.4).
                            alert: problem != ProfileProblem.offline,
                          ),
                          const SizedBox(height: TaSpace.md),
                        ],
                        GuidedRow(
                          key: const ValueKey('profile-name'),
                          icon: Icons.badge_outlined,
                          label: 'Mudar nome',
                          onTap: () => _edit(const EditNameScreen()),
                        ),
                        const SizedBox(height: TaSpace.md),
                        GuidedRow(
                          key: const ValueKey('profile-phone'),
                          icon: Icons.phone,
                          label: 'Mudar telefone',
                          onTap: () => _edit(const EditPhoneScreen()),
                        ),
                        if (_checked && _canChange != false) ...[
                          const SizedBox(height: TaSpace.md),
                          GuidedRow(
                            key: const ValueKey('profile-password'),
                            icon: Icons.key_outlined,
                            label: 'Trocar senha',
                            detail: problem == ProfileProblem.offline
                                ? 'Precisa de internet'
                                : null,
                            onTap: _changePassword,
                          ),
                        ],
                        const SizedBox(height: TaSpace.md),
                        GuidedRow(
                          key: const ValueKey('profile-logout'),
                          icon: Icons.logout,
                          label: 'Sair',
                          onTap: () => confirmLogout(context),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

/// Iniciais num disco amarelo: a mesma cor do brinco, sem ser um brinco, que é
/// só de animal.
class InitialsAvatar extends StatelessWidget {
  const InitialsAvatar({super.key, required this.name, this.size = 112});

  final String name;
  final double size;

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: TaColors.tagYellow,
        shape: BoxShape.circle,
        border: Border.all(color: TaColors.tagYellowDeep, width: size / 28),
      ),
      child: Text(
        initials(name),
        textScaler: TextScaler.noScaling,
        style: Theme.of(context).textTheme.displayMedium!.copyWith(
          fontSize: size * .36,
          height: 1,
          color: TaColors.stamp,
        ),
      ),
    ),
  );
}

/// Quem é: iniciais, nome, o que faz aqui e em que fazenda. Em tela baixa o
/// disco vai ao lado do nome, para as ações aparecerem sem rolar tanto.
class _Identity extends StatelessWidget {
  const _Identity({required this.name, required this.lines});

  final String name;
  final List<String> lines;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final size = MediaQuery.sizeOf(context);
    final scale = MediaQuery.textScalerOf(context).scale(1);
    final beside =
        !isWideScreen(context) &&
        size.height < 760 &&
        size.width / scale >= 300;
    final align = beside ? TextAlign.start : TextAlign.center;
    final words = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: beside
          ? CrossAxisAlignment.start
          : CrossAxisAlignment.center,
      children: [
        Text(
          name,
          textAlign: align,
          style: (beside ? t.titleLarge : t.headlineMedium)!.copyWith(
            color: TaColors.paperInk,
          ),
        ),
        for (final line in lines) ...[
          const SizedBox(height: TaSpace.xs),
          Text(
            line,
            textAlign: align,
            style: t.bodyMedium!.copyWith(color: TaColors.paperInkSoft),
          ),
        ],
      ],
    );
    return Container(
      padding: EdgeInsets.all(beside ? TaSpace.md : TaSpace.lg),
      decoration: BoxDecoration(
        color: TaColors.pasture,
        borderRadius: const BorderRadius.all(TaRadius.rLg),
        border: Border.all(color: TaColors.line, width: TaMetrics.cardBorder),
      ),
      child: beside
          ? Row(
              children: [
                InitialsAvatar(name: name, size: 88),
                const SizedBox(width: TaSpace.md),
                Expanded(child: words),
              ],
            )
          : Column(
              children: [
                InitialsAvatar(name: name),
                const SizedBox(height: TaSpace.md),
                words,
              ],
            ),
    );
  }
}

/// Uma coisa que o aparelho sabe da pessoa.
class KnownFact extends StatelessWidget {
  const KnownFact({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return MergeSemantics(
      child: Row(
        children: [
          Icon(icon, size: 32, color: TaColors.pastureInk),
          const SizedBox(width: TaSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: t.bodySmall),
                Text(value, style: t.titleMedium),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
