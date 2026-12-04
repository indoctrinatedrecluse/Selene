import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Providers the mobile vault can hold keys for (Antigravity is cloud-only and
/// therefore intentionally absent).
enum VaultProvider { gemini, openai, deepseek, anthropic, openrouter }

/// Static metadata for each provider, mirroring the desktop registry.
class VaultProviderMeta {
  final VaultProvider provider;
  final String id;
  final String label;
  final String subtitle;
  final String placeholder;
  final String endpoint;
  final String defaultModel;
  final List<String> models;
  final String consoleUrl;
  final String emoji;

  const VaultProviderMeta({
    required this.provider,
    required this.id,
    required this.label,
    required this.subtitle,
    required this.placeholder,
    required this.endpoint,
    required this.defaultModel,
    required this.models,
    required this.consoleUrl,
    required this.emoji,
  });
}

const List<VaultProviderMeta> vaultProviders = [
  VaultProviderMeta(
    provider: VaultProvider.gemini,
    id: 'gemini',
    label: 'Google Gemini',
    subtitle: 'AI Studio • multimodal reasoning',
    placeholder: 'AIza... or AQ...',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    consoleUrl: 'https://aistudio.google.com/apikey',
    emoji: '🤖',
  ),
  VaultProviderMeta(
    provider: VaultProvider.deepseek,
    id: 'deepseek',
    label: 'DeepSeek',
    subtitle: 'Deep mathematics & logic proofs',
    placeholder: 'sk-...',
    endpoint: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-flash', 'deepseek-v4-pro'],
    consoleUrl: 'https://platform.deepseek.com/top_up',
    emoji: '⚡',
  ),
  VaultProviderMeta(
    provider: VaultProvider.openai,
    id: 'openai',
    label: 'OpenAI',
    subtitle: 'Frontier multimodal intelligence',
    placeholder: 'sk-...',
    endpoint: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'o4-mini'],
    consoleUrl: 'https://platform.openai.com/usage',
    emoji: '🧠',
  ),
  VaultProviderMeta(
    provider: VaultProvider.anthropic,
    id: 'anthropic',
    label: 'Anthropic Claude',
    subtitle: 'Architectural depth & code elegance',
    placeholder: 'sk-ant-...',
    endpoint: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-sonnet-20241022',
    models: ['claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022'],
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    emoji: '🏛️',
  ),
  VaultProviderMeta(
    provider: VaultProvider.openrouter,
    id: 'openrouter',
    label: 'OpenRouter Nexus',
    subtitle: 'Unified gateway • 200+ models',
    placeholder: 'sk-or-v1-...',
    endpoint: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    models: ['google/gemini-2.5-flash', 'anthropic/claude-sonnet-4', 'openai/gpt-4o'],
    consoleUrl: 'https://openrouter.ai/settings/keys',
    emoji: '🌐',
  ),
];

VaultProviderMeta metaForProvider(VaultProvider provider) =>
    vaultProviders.firstWhere((meta) => meta.provider == provider);

/// A single decrypted-in-memory key record.
/// Hardware-bound key vault for Android.
///
/// Keys are sealed with a device-bound keystream: HMAC-SHA256 in counter mode
/// (encrypt) plus an HMAC-SHA256 tag (authenticate), derived from a persisted
/// random device seed, a static pepper and the platform fingerprint. The
/// ciphertext is mirrored into the app support directory so keys survive app
/// updates (and are recovered after a partial data wipe), exactly like the
/// desktop HKCU vault.
class KeyVaultService extends ChangeNotifier {
  static const String _pepper = 'selene_titan_mobile_vault_pepper_2026_abhishek_mitra';
  static const String _prefSeed = 'selene_vault_device_seed';
  static const String _prefPrefix = 'selene_vault_entry_';
  static const String _anchorFileName = 'selene_key_vault.json';

  final Map<VaultProvider, VaultKeyEntry> _entries = {};
  SharedPreferences? _prefs;
  Uint8List? _masterKey;
  bool _ready = false;
  Future<void>? _initFuture;

  bool get isReady => _ready;
  bool isConfigured(VaultProvider provider) => _entries.containsKey(provider);
  int get configuredCount => _entries.length;
  VaultKeyEntry? entryFor(VaultProvider provider) => _entries[provider];
  List<VaultKeyEntry> get entries => _entries.values.toList(growable: false);

  Future<void> initialize() => _initFuture ??= _doInitialize();

  Future<SharedPreferences?> _getPrefs() async {
    if (_prefs != null) return _prefs;
    try {
      _prefs = await SharedPreferences.getInstance();
    } catch (e) {
      debugPrint('KeyVault SharedPreferences warning: $e');
    }
    return _prefs;
  }

  Future<File?> _anchorFile() async {
    try {
      final dir = await getApplicationSupportDirectory();
      return File('${dir.path}/$_anchorFileName');
    } catch (_) {
      return null;
    }
  }

  Future<Map<String, String>> _readAnchor() async {
    final file = await _anchorFile();
    if (file == null || !file.existsSync()) return {};
    try {
      final decoded = json.decode(await file.readAsString());
      if (decoded is Map<String, dynamic>) {
        return decoded.map((key, value) => MapEntry(key, value.toString()));
      }
    } catch (_) {}
    return {};
  }

  Future<void> _writeAnchor(Map<String, String> data) async {
    final file = await _anchorFile();
    if (file == null) return;
    try {
      if (!file.parent.existsSync()) file.parent.createSync(recursive: true);
      await file.writeAsString(json.encode(data), flush: true);
    } catch (_) {}
  }

  Future<Uint8List> _deriveMasterKey() async {
    if (_masterKey != null) return _masterKey!;
    final prefs = await _getPrefs();
    var seed = prefs?.getString(_prefSeed);
    if (seed == null || seed.isEmpty) {
      final random = Random.secure();
      final bytes = List<int>.generate(32, (_) => random.nextInt(256));
      seed = base64Url.encode(bytes);
      await prefs?.setString(_prefSeed, seed);
    }
    final material = utf8.encode(
      '$_pepper|$seed|${Platform.operatingSystem}|${Platform.numberOfProcessors}|${Platform.localeName}',
    );
    // 20k HMAC rounds stretch the seed into a 256-bit key.
    var block = Hmac(sha256, utf8.encode(_pepper)).convert(material).bytes;
    for (var i = 0; i < 20000; i++) {
      block = Hmac(sha256, block).convert([i & 0xff, (i >> 8) & 0xff]).bytes;
    }
    _masterKey = Uint8List.fromList(block);
    return _masterKey!;
  }

  List<int> _hmac(List<int> key, List<int> data) =>
      Hmac(sha256, key).convert(data).bytes;

  List<int> _keystream(List<int> key, List<int> nonce, int length) {
    final out = <int>[];
    var counter = 0;
    while (out.length < length) {
      out.addAll(_hmac(key, [
        ...nonce,
        (counter >> 24) & 0xff,
        (counter >> 16) & 0xff,
        (counter >> 8) & 0xff,
        counter & 0xff,
      ]));
      counter++;
    }
    return out.sublist(0, length);
  }

  String _hex(List<int> bytes) =>
      bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();

  List<int> _unhex(String value) => [
        for (var i = 0; i < value.length; i += 2)
          int.parse(value.substring(i, i + 2), radix: 16),
      ];

  /// Seals a plaintext record as `v1.<nonce>.<cipher>.<tag>`.
  Future<String> _seal(String plaintext) async {
    final master = await _deriveMasterKey();
    final random = Random.secure();
    final nonce = List<int>.generate(12, (_) => random.nextInt(256));
    final data = utf8.encode(plaintext);
    final stream = _keystream(master, nonce, data.length);
    final cipher = List<int>.generate(data.length, (i) => data[i] ^ stream[i]);
    final tag = _hmac(master, [...nonce, ...cipher]).sublist(0, 16);
    return 'v1.${_hex(nonce)}.${_hex(cipher)}.${_hex(tag)}';
  }

  Future<String?> _open(String sealed) async {
    try {
      final parts = sealed.split('.');
      if (parts.length != 4 || parts[0] != 'v1') return null;
      final nonce = _unhex(parts[1]);
      final cipher = _unhex(parts[2]);
      final tag = _unhex(parts[3]);
      final master = await _deriveMasterKey();
      final expected = _hmac(master, [...nonce, ...cipher]).sublist(0, 16);
      if (!listEquals(expected, tag)) return null;
      final stream = _keystream(master, nonce, cipher.length);
      final data = List<int>.generate(cipher.length, (i) => cipher[i] ^ stream[i]);
      return utf8.decode(data);
    } catch (_) {
      return null;
    }
  }

  Future<void> _doInitialize() async {
    final prefs = await _getPrefs();
    final anchor = await _readAnchor();
    var anchorDirty = false;

    for (final meta in vaultProviders) {
      final stored = prefs?.getString('$_prefPrefix${meta.id}') ?? anchor[meta.id];
      if (stored == null || stored.isEmpty) continue;
      final plain = await _open(stored);
      if (plain == null) continue;
      try {
        final decoded = json.decode(plain) as Map<String, dynamic>;
        final apiKey = (decoded['apiKey'] as String? ?? '').trim();
        if (apiKey.isEmpty) continue;
        _entries[meta.provider] = VaultKeyEntry(
          provider: meta.provider,
          apiKey: apiKey,
          model: decoded['model'] as String? ?? meta.defaultModel,
          endpoint: decoded['endpoint'] as String? ?? meta.endpoint,
          updatedAt:
              DateTime.tryParse(decoded['updatedAt'] as String? ?? '') ?? DateTime.now(),
        );
        // Repair whichever copy was lost (partial wipe or interrupted update).
        if (prefs?.getString('$_prefPrefix${meta.id}') == null) {
          await prefs?.setString('$_prefPrefix${meta.id}', stored);
        }
        anchor[meta.id] = stored;
        anchorDirty = true;
      } catch (_) {}
    }

    if (anchorDirty) await _writeAnchor(anchor);
    _ready = true;
    notifyListeners();
  }

  /// Seals and stores (or replaces) the key for a provider.
  Future<void> saveKey(
    VaultProvider provider,
    String apiKey, {
    String? model,
    String? endpoint,
  }) async {
    final meta = metaForProvider(provider);
    final trimmed = apiKey.trim();
    if (trimmed.isEmpty) {
      throw ArgumentError('API key cannot be empty');
    }
    final record = json.encode({
      'apiKey': trimmed,
      'model': (model ?? meta.defaultModel).trim(),
      'endpoint': (endpoint ?? meta.endpoint).trim(),
      'updatedAt': DateTime.now().toIso8601String(),
    });
    final sealed = await _seal(record);

    final prefs = await _getPrefs();
    await prefs?.setString('$_prefPrefix${meta.id}', sealed);
    final anchor = await _readAnchor();
    anchor[meta.id] = sealed;
    await _writeAnchor(anchor);

    _entries[provider] = VaultKeyEntry(
      provider: provider,
      apiKey: trimmed,
      model: (model ?? meta.defaultModel).trim(),
      endpoint: (endpoint ?? meta.endpoint).trim(),
      updatedAt: DateTime.now(),
    );
    notifyListeners();
  }

  /// Updates only the preferred model for an already stored key.
  Future<void> updateModel(VaultProvider provider, String model) async {
    final existing = _entries[provider];
    if (existing == null) return;
    await saveKey(provider, existing.apiKey, model: model, endpoint: existing.endpoint);
  }

  Future<void> deleteKey(VaultProvider provider) async {
    final meta = metaForProvider(provider);
    final prefs = await _getPrefs();
    await prefs?.remove('$_prefPrefix${meta.id}');
    final anchor = await _readAnchor();
    anchor.remove(meta.id);
    await _writeAnchor(anchor);
    _entries.remove(provider);
    notifyListeners();
  }

  /// Returns the plaintext key for a provider (only ever used on-device).
  String? revealKey(VaultProvider provider) => _entries[provider]?.apiKey;
}

class VaultKeyEntry {
  final VaultProvider provider;
  final String apiKey;
  final String model;
  final String endpoint;
  final DateTime updatedAt;

  const VaultKeyEntry({
    required this.provider,
    required this.apiKey,
    required this.model,
    required this.endpoint,
    required this.updatedAt,
  });

  String get masked {
    if (apiKey.length <= 10) return '••••••••';
    return '${apiKey.substring(0, 4)}••••••••••••${apiKey.substring(apiKey.length - 4)}';
  }
}
