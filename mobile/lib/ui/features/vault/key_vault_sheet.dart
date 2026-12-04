import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import 'package:selene_mobile/data/services/byok_chat_service.dart';
import 'package:selene_mobile/data/services/key_vault_service.dart';
import 'package:selene_mobile/ui/core/theme.dart';

/// Unified, theme-consistent API key vault for mobile.
///
/// Reaches feature parity with the desktop "Key Vault" modal: store, mask,
/// reveal, copy, test and delete provider keys — all on-device.
class KeyVaultSheet extends StatefulWidget {
  const KeyVaultSheet({super.key});

  @override
  State<KeyVaultSheet> createState() => _KeyVaultSheetState();
}

class _KeyVaultSheetState extends State<KeyVaultSheet> {
  final Map<VaultProvider, TextEditingController> _controllers = {};
  final Map<VaultProvider, bool> _revealed = {};
  final Map<VaultProvider, bool> _saving = {};
  final Map<VaultProvider, ByokProbeResult?> _probes = {};

  String? _feedback;
  bool _feedbackOk = true;
  ByokChatService? _chatService;

  @override
  void initState() {
    super.initState();
    for (final meta in vaultProviders) {
      _controllers[meta.provider] = TextEditingController();
      _revealed[meta.provider] = false;
      _saving[meta.provider] = false;
      _probes[meta.provider] = null;
    }
    _chatService = ByokChatService();
  }

  @override
  void dispose() {
    for (final controller in _controllers.values) {
      controller.dispose();
    }
    _chatService?.dispose();
    super.dispose();
  }

  void _setFeedback(String message, {bool ok = true}) {
    setState(() {
      _feedback = message;
      _feedbackOk = ok;
    });
  }

  Future<void> _save(VaultProvider provider, KeyVaultService vault) async {
    final controller = _controllers[provider]!;
    final value = controller.text.trim();
    if (value.isEmpty) {
      _setFeedback('Paste an API key before saving.', ok: false);
      return;
    }
    setState(() => _saving[provider] = true);
    try {
      await vault.saveKey(provider, value);
      controller.clear();
      _setFeedback('${metaForProvider(provider).label} key sealed into the vault.');
    } catch (err) {
      _setFeedback('Could not store the key: $err', ok: false);
    } finally {
      if (mounted) setState(() => _saving[provider] = false);
    }
  }

  Future<void> _test(VaultProvider provider, KeyVaultService vault) async {
    final entry = vault.entryFor(provider);
    if (entry == null) return;
    setState(() => _saving[provider] = true);
    final result = await _chatService!.probe(entry);
    if (!mounted) return;
    setState(() {
      _saving[provider] = false;
      _probes[provider] = result;
    });
    if (result.ok) {
      _setFeedback(
        '${metaForProvider(provider).label}: ${result.models.length} live models in ${result.latencyMs} ms'
        '${result.balanceLabel != null ? ' · ${result.balanceLabel}' : ''}',
      );
    } else {
      _setFeedback(result.issue?.message ?? 'Connection test failed.', ok: false);
    }
  }

  Future<void> _delete(VaultProvider provider, KeyVaultService vault) async {
    await vault.deleteKey(provider);
    setState(() {
      _probes[provider] = null;
      _revealed[provider] = false;
    });
    _setFeedback('${metaForProvider(provider).label} key removed from this device.');
  }

  @override
  Widget build(BuildContext context) {
    final vault = context.watch<KeyVaultService>();

    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.92),
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Center(
            child: Container(
              width: 42,
              height: 4,
              decoration: BoxDecoration(
                color: SeleneTheme.border,
                borderRadius: BorderRadius.circular(999),
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              const Text('🔐', style: TextStyle(fontSize: 20)),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'API Key Vault',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.bold,
                        color: SeleneTheme.textPrimary,
                      ),
                    ),
                    Text(
                      '${vault.configuredCount}/${vaultProviders.length} providers configured · sealed on-device',
                      style: const TextStyle(fontSize: 11, color: SeleneTheme.textMuted),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (_feedback != null)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: (_feedbackOk ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger)
                    .withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: (_feedbackOk ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger)
                      .withValues(alpha: 0.4),
                ),
              ),
              child: Text(
                _feedback!,
                style: TextStyle(
                  fontSize: 11,
                  color: _feedbackOk ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger,
                ),
              ),
            ),
          Flexible(
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: vaultProviders.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (context, index) => _buildProviderCard(vaultProviders[index], vault),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildProviderCard(VaultProviderMeta meta, KeyVaultService vault) {
    final entry = vault.entryFor(meta.provider);
    final configured = entry != null;
    final probe = _probes[meta.provider];
    final busy = _saving[meta.provider] ?? false;
    final revealed = _revealed[meta.provider] ?? false;

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: SeleneTheme.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: configured
              ? SeleneTheme.emeraldSuccess.withValues(alpha: 0.35)
              : SeleneTheme.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(meta.emoji, style: const TextStyle(fontSize: 16)),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      meta.label,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: SeleneTheme.textPrimary,
                      ),
                    ),
                    Text(
                      meta.subtitle,
                      style: const TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                    ),
                  ],
                ),
              ),
              if (configured)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: SeleneTheme.emeraldSuccess.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: SeleneTheme.emeraldSuccess.withValues(alpha: 0.4),
                    ),
                  ),
                  child: Text(
                    revealed ? entry.apiKey : entry.masked,
                    style: const TextStyle(
                      fontSize: 9,
                      fontFamily: 'monospace',
                      color: SeleneTheme.emeraldSuccess,
                    ),
                  ),
                )
              else
                const Text(
                  'Not configured',
                  style: TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _controllers[meta.provider],
                  obscureText: !revealed,
                  style: const TextStyle(fontSize: 12, fontFamily: 'monospace'),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: configured ? 'Enter new key to update…' : meta.placeholder,
                    hintStyle: const TextStyle(fontSize: 11, color: SeleneTheme.textMuted),
                    prefixIcon:
                        const Icon(Icons.vpn_key, size: 16, color: SeleneTheme.textMuted),
                    suffixIcon: IconButton(
                      icon: Icon(
                        revealed ? Icons.visibility_off : Icons.visibility,
                        size: 16,
                        color: SeleneTheme.textMuted,
                      ),
                      onPressed: () => setState(() => _revealed[meta.provider] = !revealed),
                    ),
                    filled: true,
                    fillColor: SeleneTheme.background,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(8),
                      borderSide: const BorderSide(color: SeleneTheme.border),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(8),
                      borderSide: const BorderSide(color: SeleneTheme.border),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: busy ? null : () => _save(meta.provider, vault),
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  backgroundColor: SeleneTheme.lunarCyan,
                  foregroundColor: SeleneTheme.background,
                ),
                child: busy
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Save', style: TextStyle(fontSize: 11)),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              OutlinedButton.icon(
                onPressed: configured && !busy ? () => _test(meta.provider, vault) : null,
                icon: const Icon(Icons.bolt, size: 14),
                label: const Text('Test', style: TextStyle(fontSize: 11)),
                style: OutlinedButton.styleFrom(
                  foregroundColor: SeleneTheme.lunarCyan,
                  side: const BorderSide(color: SeleneTheme.border),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                ),
              ),
              if (configured)
                OutlinedButton.icon(
                  onPressed: () => Clipboard.setData(ClipboardData(text: entry.apiKey)),
                  icon: const Icon(Icons.copy, size: 14),
                  label: const Text('Copy', style: TextStyle(fontSize: 11)),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: SeleneTheme.textSecondary,
                    side: const BorderSide(color: SeleneTheme.border),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  ),
                ),
              if (configured)
                OutlinedButton.icon(
                  onPressed: () => _delete(meta.provider, vault),
                  icon: const Icon(Icons.delete_outline, size: 14),
                  label: const Text('Remove', style: TextStyle(fontSize: 11)),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: SeleneTheme.roseDanger,
                    side: BorderSide(color: SeleneTheme.roseDanger.withValues(alpha: 0.4)),
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  ),
                ),
            ],
          ),
          if (probe != null) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: (probe.ok ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger)
                    .withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: (probe.ok ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger)
                      .withValues(alpha: 0.35),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    probe.ok
                        ? 'Connection OK · ${probe.latencyMs} ms · ${probe.models.length} models'
                        : (probe.issue?.title ?? 'Connection failed'),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: probe.ok ? SeleneTheme.emeraldSuccess : SeleneTheme.roseDanger,
                    ),
                  ),
                  if (!probe.ok && probe.issue != null)
                    Text(
                      probe.issue!.message,
                      style: const TextStyle(fontSize: 10, color: SeleneTheme.textSecondary),
                    ),
                  if (!probe.ok && probe.issue?.hint != null)
                    Text(
                      probe.issue!.hint!,
                      style: const TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                    ),
                  if (probe.balanceLabel != null)
                    Text(
                      'balance ${probe.balanceLabel}'
                      '${probe.balanceDetail != null ? ' · ${probe.balanceDetail}' : ''}',
                      style: const TextStyle(fontSize: 10, color: SeleneTheme.textMuted),
                    ),
                  if (probe.ok && probe.models.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Wrap(
                        spacing: 4,
                        runSpacing: 4,
                        children: probe.models
                            .take(8)
                            .map(
                              (model) => Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: SeleneTheme.background,
                                  borderRadius: BorderRadius.circular(4),
                                  border: Border.all(color: SeleneTheme.border),
                                ),
                                child: Text(
                                  '$model · live',
                                  style: const TextStyle(
                                    fontSize: 9,
                                    fontFamily: 'monospace',
                                    color: SeleneTheme.lunarCyan,
                                  ),
                                ),
                              ),
                            )
                            .toList(),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}


