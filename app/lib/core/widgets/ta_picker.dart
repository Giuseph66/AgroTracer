import 'package:flutter/material.dart';

import '../theme/tokens.dart';

/// Escolha de uma opção numa folha que sobe do pé da tela, no lugar do
/// dropdown do sistema, que abre por cima do campo e corta a lista.
class TaPicker<T> extends StatelessWidget {
  const TaPicker({
    super.key,
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
  });

  final String label;
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;

  Future<void> _open(BuildContext context) async {
    final chosen = await showModalBottomSheet<(T,)>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.symmetric(vertical: TaSpace.md),
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: TaSpace.md),
            child: Text(label, style: Theme.of(context).textTheme.titleLarge),
          ),
          for (final (option, name) in options)
            ListTile(
              minTileHeight: 56,
              title: Text(name),
              selected: option == value,
              trailing: option == value ? const Icon(Icons.check) : null,
              onTap: () => Navigator.pop(context, (option,)),
            ),
        ],
      ),
    );
    if (chosen != null) onChanged(chosen.$1);
  }

  @override
  Widget build(BuildContext context) {
    var name = '';
    for (final (option, text) in options) {
      if (option == value) name = text;
    }
    return Semantics(
      button: true,
      child: InkWell(
        onTap: () => _open(context),
        borderRadius: const BorderRadius.all(TaRadius.rMd),
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: label,
            isDense: true,
            suffixIcon: const Icon(Icons.expand_more),
          ),
          child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
      ),
    );
  }
}
