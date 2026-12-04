import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'package:selene_mobile/data/services/byok_chat_service.dart';
import 'package:selene_mobile/data/services/key_vault_service.dart';
import 'package:selene_mobile/ui/core/theme.dart';
import 'package:selene_mobile/ui/features/vault/key_vault_sheet.dart';

class _ChatTurn {
  final String role;
  final String content;
  final ByokUsage? usage;
  final ByokIssue? issue;

  const _ChatTurn({
    required this.role,
    required this.content,
    this.usage,
    this.issue,
  });
}

/// Direct BYOK chat — the mobile counterpart of the desktop Delphic Oracle.
///
/// Requests go straight from the phone to the chosen provider with the key held
/// in the local vault; no Selene backend sits in the path, so the key never
/// leaves the device. Usage chips and provider error cards match desktop.
class ByokChatSheet extends StatefulWidget {
  final String activeContext;
  final void Function(String text)? onInsertResult;

  const ByokChatSheet({super.key, this.activeContext = '', this.onInsertResult});

  @override
  State<ByokChatSheet> createState() => _ByokChatSheetState();
}

class _ByokChatSheetState extends State<ByokChatSheet> {
  final TextEditingController _input = TextEditingController();
  final ScrollController _scroll = ScrollController();
  final List<_ChatTurn> _turns = [];

  ByokChatService? _service;
  VaultProvider? _provider;
  String? _model;
  bool _streaming = false;
  ByokProbeResult? _probe;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _service ??= ByokChatService();
    final vault = context.read<KeyVaultService>();
    if (_provider == null) {
      final first = vaultProviders.firstWhere(
        (meta) => vault.isConfigured(meta.provider),
        orElse: () => vaultProviders.first,
      );
      _provider = first.provider;
      _model = vault.entryFor(first.provider)?.model ?? first.defaultModel;
    }
  }

  @override
  void dispose() {
    _service?.dispose();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _runProbe() async {
    final vault = context.read<KeyVaultService>();
    if (_provider == null) return;
    final entry = vault.entryFor(_provider!);
    if (entry == null) return;
    final result = await _service!.probe(entry);
    if (!mounted) return;
    setState(() => _probe = result);
  }

  Future<void> _send() async {
    final prompt = _input.text.trim();
    final vault = context.read<KeyVaultService>();
    if (prompt.isEmpty || _streaming || _provider == null) return;
    final entry = vault.entryFor(_provider!);
    if (entry == null) return;

    final activeEntry = VaultKeyEntry(
      provider: entry.provider,
      apiKey: entry.apiKey,
      model: _model ?? entry.model,
      endpoint: entry.endpoint,
      updatedAt: entry.updatedAt,
    );

    _input.clear();
    final history = <ByokMessage>[
      if (widget.activeContext.trim().isNotEmpty)
        ByokMessage(role: 'user', content: 'Document context:\n${widget.activeContext}'),
      for (final turn in _turns)
        if (turn.issue == null && turn.content.isNotEmpty)
          ByokMessage(role: turn.role, content: turn.content),
      ByokMessage(role: 'user', content: prompt),
    ];

    setState(() {
      _turns.add(_ChatTurn(role: 'user', content: prompt));
      _turns.add(const _ChatTurn(role: 'assistant', content: ''));
      _streaming = true;
    });
    _scrollToBottom();

    final assistantIndex = _turns.length - 1;
    final buffer = StringBuffer();
    ByokUsage? usage;
    ByokIssue? issue;

    await for (final event in _service!.streamChat(entry: activeEntry, messages: history)) {
      if (!mounted) break;
      if (event is ByokDelta) {
        buffer.write(event.text);
        setState(() {
          _turns[assistantIndex] =
              _ChatTurn(role: 'assistant', content: buffer.toString());
        });
        _scrollToBottom();
      } else if (event is ByokUsageEvent) {
        usage = event.usage;
      } else if (event is ByokErrorEvent) {
        issue = event.issue;
      }
    }

    if (!mounted) return;
    setState(() {
      _streaming = false;
      _turns[assistantIndex] = _ChatTurn(
        role: 'assistant',
        content: buffer.toString(),
        usage: usage,
        issue: issue,
      );
    });
    _scrollToBottom();
  }

  @override
  Widget build(BuildContext context) {
    final vault = context.watch<KeyVaultService>();
    final configured = vaultProviders
        .where((meta) => vault.isConfigured(meta.provider))
        .toList(growable: false);
    final entry = _provider != null ? vault.entryFor(_provider!) : null;
    final meta = _provider != null ? metaForProvider(_provider!) : null;

    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.92),
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Text('🕊️', style: TextStyle(fontSize: 18)),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'BYOK Oracle Chat',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.bold,
                        color: SeleneTheme.textPrimary,
                      ),
                    ),
                    Text(
                      configured.isEmpty
                          ? 'No keys yet — open the vault to add one'
                          : 'On-device keys · direct to ${meta?.label ?? 'provider'}',
                      style: const TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                    ),
                  ],
                ),
              ),
              IconButton(
                tooltip: 'Test connection',
                onPressed: entry == null ? null : _runProbe,
                icon: const Icon(Icons.bolt, size: 18, color: SeleneTheme.lunarCyan),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (configured.isEmpty)
            Expanded(child: _buildEmptyState())
          else ...[
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  for (final providerMeta in configured)
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: ChoiceChip(
                        label: Text(
                          '${providerMeta.emoji} ${providerMeta.label}',
                          style: const TextStyle(fontSize: 10),
                        ),
                        selected: _provider == providerMeta.provider,
                        onSelected: (_) => setState(() {
                          _provider = providerMeta.provider;
                          _model = vault.entryFor(providerMeta.provider)?.model ??
                              providerMeta.defaultModel;
                          _probe = null;
                        }),
                        backgroundColor: SeleneTheme.surface,
                        selectedColor: SeleneTheme.lunarCyan.withValues(alpha: 0.2),
                      ),
                    ),
                ],
              ),
            ),
            if (meta != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: DropdownButton<String>(
                  value: {
                    ...meta.models,
                    ?_model,
                    ...?_probe?.models,
                  }.contains(_model)
                      ? _model
                      : meta.models.first,
                  isExpanded: true,
                  dropdownColor: SeleneTheme.surfaceElevated,
                  style: const TextStyle(fontSize: 11, color: SeleneTheme.textSecondary),
                  items: [
                    for (final model in {
                      ...meta.models,
                      ?_model,
                      ...?_probe?.models,
                    })
                      DropdownMenuItem(
                        value: model,
                        child: Text(model, overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: (value) => setState(() => _model = value),
                ),
              ),
            if (_probe != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  _probe!.ok
                      ? 'Test OK · ${_probe!.latencyMs} ms · ${_probe!.models.length} live models'
                          '${_probe!.balanceLabel != null ? ' · ${_probe!.balanceLabel}' : ''}'
                      : 'Test failed · ${_probe!.issue?.title ?? 'unknown error'}',
                  style: TextStyle(
                    fontSize: 10,
                    color: _probe!.ok ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger,
                  ),
                ),
              ),
            const SizedBox(height: 8),
            Flexible(
              child: _turns.isEmpty
                  ? Center(
                      child: Text(
                        'Ask ${meta?.label ?? 'the Oracle'} about this document.\n'
                        'Responses stream straight from your own key.',
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 11, color: SeleneTheme.textMuted),
                      ),
                    )
                  : ListView.builder(
                      controller: _scroll,
                      shrinkWrap: true,
                      itemCount: _turns.length,
                      itemBuilder: (context, index) => _buildTurn(_turns[index]),
                    ),
            ),
            const SizedBox(height: 8),
            _buildComposer(entry == null),
          ],
        ],
      ),
    );
  }

  Widget _buildEmptyState() {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            '🔐 No provider keys on this device yet.',
            style: TextStyle(fontSize: 12, color: SeleneTheme.textSecondary),
          ),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: () {
              Navigator.of(context).pop();
              showModalBottomSheet(
                context: context,
                isScrollControlled: true,
                builder: (_) => const KeyVaultSheet(),
              );
            },
            icon: const Icon(Icons.vpn_key, size: 16),
            label: const Text('Open Key Vault'),
          ),
        ],
      ),
    );
  }

  Widget _buildComposer(bool noKey) {
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: _input,
            minLines: 1,
            maxLines: 4,
            style: const TextStyle(fontSize: 12),
            onSubmitted: (_) => _send(),
            decoration: InputDecoration(
              isDense: true,
              hintText: 'Ask the Oracle…',
              hintStyle: const TextStyle(fontSize: 11, color: SeleneTheme.textMuted),
              filled: true,
              fillColor: SeleneTheme.background,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: const BorderSide(color: SeleneTheme.border),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: const BorderSide(color: SeleneTheme.border),
              ),
            ),
          ),
        ),
        const SizedBox(width: 8),
        FilledButton(
          onPressed: _streaming || noKey ? null : _send,
          style: FilledButton.styleFrom(
            backgroundColor: SeleneTheme.lunarCyan,
            foregroundColor: SeleneTheme.background,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          ),
          child: _streaming
              ? const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.send, size: 16),
        ),
      ],
    );
  }

  Widget _buildTurn(_ChatTurn turn) {
    final isUser = turn.role == 'user';
    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 3),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.82),
        decoration: BoxDecoration(
          color: isUser
              ? SeleneTheme.lunarCyan.withValues(alpha: 0.12)
              : SeleneTheme.surfaceElevated,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: turn.issue != null
                ? SeleneTheme.roseDanger.withValues(alpha: 0.45)
                : SeleneTheme.border,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (turn.issue != null) ...[
              Text(
                turn.issue!.title,
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: SeleneTheme.roseDanger,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                turn.issue!.message,
                style: const TextStyle(fontSize: 10.5, color: SeleneTheme.textSecondary),
              ),
              if (turn.issue!.hint != null)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    turn.issue!.hint!,
                    style: const TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                  ),
                ),
            ] else
              SelectableText(
                turn.content.isEmpty ? '…' : turn.content,
                style: const TextStyle(
                  fontSize: 12,
                  color: SeleneTheme.textPrimary,
                  height: 1.35,
                ),
              ),
            if (turn.usage != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  '${turn.usage!.inputTokens} in · ${turn.usage!.outputTokens} out'
                  '${turn.usage!.costUsd != null ? ' · ~\$${turn.usage!.costUsd!.toStringAsFixed(6)}' : ''}',
                  style: const TextStyle(
                    fontSize: 9,
                    fontFamily: 'monospace',
                    color: SeleneTheme.textMuted,
                  ),
                ),
              ),
            if (!isUser && widget.onInsertResult != null && turn.content.isNotEmpty)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: () => widget.onInsertResult!(turn.content),
                  icon: const Icon(Icons.add, size: 12),
                  label: const Text('Insert', style: TextStyle(fontSize: 10)),
                  style: TextButton.styleFrom(
                    foregroundColor: SeleneTheme.lunarCyan,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    minimumSize: const Size(0, 26),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
