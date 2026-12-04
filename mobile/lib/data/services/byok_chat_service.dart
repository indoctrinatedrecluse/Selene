import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'key_vault_service.dart';

/// One turn in a BYOK conversation.
class ByokMessage {
  final String role; // user | assistant
  final String content;

  const ByokMessage({required this.role, required this.content});

  Map<String, dynamic> toGemini() => {
        'role': role == 'assistant' ? 'model' : 'user',
        'parts': [
          {'text': content},
        ],
      };

  Map<String, String> toOpenAi() => {'role': role, 'content': content};
}

/// Token accounting reported by the provider.
class ByokUsage {
  final int inputTokens;
  final int outputTokens;
  final double? costUsd;

  const ByokUsage({
    required this.inputTokens,
    required this.outputTokens,
    this.costUsd,
  });

  int get totalTokens => inputTokens + outputTokens;
}

/// A classified provider failure (mirrors the desktop diagnostics contract).
class ByokIssue {
  final String code;
  final String title;
  final String message;
  final String? hint;
  final String? docsUrl;

  const ByokIssue({
    required this.code,
    required this.title,
    required this.message,
    this.hint,
    this.docsUrl,
  });
}

abstract class ByokEvent {
  const ByokEvent();
}

class ByokDelta extends ByokEvent {
  final String text;
  const ByokDelta(this.text);
}

class ByokUsageEvent extends ByokEvent {
  final ByokUsage usage;
  const ByokUsageEvent(this.usage);
}

class ByokErrorEvent extends ByokEvent {
  final ByokIssue issue;
  const ByokErrorEvent(this.issue);
}

class ByokDoneEvent extends ByokEvent {
  final String? finishReason;
  const ByokDoneEvent([this.finishReason]);
}

/// Result of a "Test connection" probe.
class ByokProbeResult {
  final bool ok;
  final int latencyMs;
  final List<String> models;
  final String? balanceLabel;
  final String? balanceDetail;
  final ByokIssue? issue;

  const ByokProbeResult({
    required this.ok,
    required this.latencyMs,
    this.models = const [],
    this.balanceLabel,
    this.balanceDetail,
    this.issue,
  });
}

/// Approximate USD list prices per million tokens — estimates only.
const Map<String, List<double>> _pricing = {
  'gemini-2.5-flash': [0.3, 2.5],
  'gemini-2.5-pro': [1.25, 10],
  'gemini-2.0-flash': [0.1, 0.4],
  'gpt-4o-mini': [0.15, 0.6],
  'gpt-4o': [2.5, 10],
  'gpt-4.1': [2, 8],
  'o4-mini': [1.1, 4.4],
  'claude-3-5-sonnet': [3, 15],
  'claude-3-5-haiku': [0.8, 4],
  'deepseek-chat': [0.27, 1.1],
  'deepseek-flash': [0.27, 1.1],
  'deepseek-reasoner': [0.55, 2.19],
  'deepseek-v4-pro': [0.55, 2.19],
};

double? estimateCost(String model, int inputTokens, int outputTokens) {
  final key = _pricing.keys.firstWhere(
    (candidate) => model.toLowerCase().startsWith(candidate),
    orElse: () => '',
  );
  if (key.isEmpty) return null;
  final price = _pricing[key]!;
  final total =
      (inputTokens / 1000000) * price[0] + (outputTokens / 1000000) * price[1];
  return double.parse(total.toStringAsFixed(6));
}

/// Direct, on-device BYOK chat client.
///
/// Keys are read from the local vault and sent straight to the provider — no
/// Selene backend is involved, so nothing transits our servers.
class ByokChatService {
  final http.Client _client;

  ByokChatService({http.Client? client}) : _client = client ?? http.Client();

  void dispose() => _client.close();

  Stream<ByokEvent> streamChat({
    required VaultKeyEntry entry,
    required List<ByokMessage> messages,
    String systemPrompt = 'You are Selene, a precise technical writing copilot.',
  }) async* {
    final meta = metaForProvider(entry.provider);
    try {
      if (entry.provider == VaultProvider.gemini) {
        yield* _streamGemini(entry, messages, systemPrompt);
      } else if (entry.provider == VaultProvider.anthropic) {
        yield* _streamAnthropic(entry, messages, systemPrompt);
      } else {
        yield* _streamOpenAiCompatible(entry, messages, systemPrompt);
      }
    } catch (err) {
      yield ByokErrorEvent(
        ByokIssue(
          code: 'network',
          title: '${meta.label} unreachable',
          message: err is SocketException
              ? 'No network route to ${entry.endpoint}. Check the device connection.'
              : err.toString(),
          hint: 'Keys stay on this device — retry when the network is back.',
        ),
      );
    }
  }

  // ---------------------------------------------------------------- Gemini --

  Stream<ByokEvent> _streamGemini(
    VaultKeyEntry entry,
    List<ByokMessage> messages,
    String systemPrompt,
  ) async* {
    final uri = Uri.parse(
      '${entry.endpoint}/models/${entry.model}:streamGenerateContent?alt=sse',
    );
    final request = http.Request('POST', uri)
      ..headers.addAll({
        'Content-Type': 'application/json',
        'x-goog-api-key': entry.apiKey,
        'Accept': 'text/event-stream',
      })
      ..body = json.encode({
        'systemInstruction': {
          'parts': [
            {'text': systemPrompt},
          ],
        },
        'contents': messages.map((m) => m.toGemini()).toList(),
      });

    final response = await _client.send(request);
    if (response.statusCode != 200) {
      final body = await response.stream.bytesToString();
      yield ByokErrorEvent(classifyIssue(entry.provider, response.statusCode, body));
      return;
    }

    var input = 0;
    var output = 0;
    String? finishReason;

    await for (final line
        in response.stream.transform(utf8.decoder).transform(const LineSplitter())) {
      if (!line.startsWith('data:')) continue;
      final payload = line.substring(5).trim();
      if (payload.isEmpty || payload == '[DONE]') continue;
      final decoded = json.decode(payload);
      if (decoded is! Map<String, dynamic>) continue;
      final candidates = decoded['candidates'];
      if (candidates is List && candidates.isNotEmpty) {
        final candidate = candidates.first as Map<String, dynamic>;
        finishReason = candidate['finishReason'] as String? ?? finishReason;
        final parts = (candidate['content'] as Map<String, dynamic>?)?['parts'];
        if (parts is List) {
          for (final part in parts) {
            final text = (part as Map<String, dynamic>)['text'];
            if (text is String && text.isNotEmpty) yield ByokDelta(text);
          }
        }
      }
      final usage = decoded['usageMetadata'];
      if (usage is Map<String, dynamic>) {
        input = (usage['promptTokenCount'] as num?)?.toInt() ?? input;
        output = (usage['candidatesTokenCount'] as num?)?.toInt() ?? output;
      }
    }

    if (input > 0 || output > 0) {
      yield ByokUsageEvent(ByokUsage(
        inputTokens: input,
        outputTokens: output,
        costUsd: estimateCost(entry.model, input, output),
      ));
    }
    yield ByokDoneEvent(finishReason);
  }

  // ------------------------------------------------- OpenAI-compatible -----

  Stream<ByokEvent> _streamOpenAiCompatible(
    VaultKeyEntry entry,
    List<ByokMessage> messages,
    String systemPrompt,
  ) async* {
    final uri = Uri.parse('${entry.endpoint}/chat/completions');
    final request = http.Request('POST', uri)
      ..headers.addAll({
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ${entry.apiKey}',
        'Accept': 'text/event-stream',
      })
      ..body = json.encode({
        'model': entry.model,
        'messages': [
          {'role': 'system', 'content': systemPrompt},
          ...messages.map((m) => m.toOpenAi()),
        ],
        'stream': true,
        'stream_options': {'include_usage': true},
      });

    final response = await _client.send(request);
    if (response.statusCode != 200) {
      final body = await response.stream.bytesToString();
      yield ByokErrorEvent(classifyIssue(entry.provider, response.statusCode, body));
      return;
    }

    var usageEmitted = false;
    String? finishReason;

    await for (final line
        in response.stream.transform(utf8.decoder).transform(const LineSplitter())) {
      if (!line.startsWith('data:')) continue;
      final payload = line.substring(5).trim();
      if (payload.isEmpty || payload == '[DONE]') continue;
      final decoded = json.decode(payload);
      if (decoded is! Map<String, dynamic>) continue;

      final choices = decoded['choices'];
      if (choices is List && choices.isNotEmpty) {
        final choice = choices.first as Map<String, dynamic>;
        finishReason = choice['finish_reason'] as String? ?? finishReason;
        final delta = choice['delta'] as Map<String, dynamic>?;
        final text = delta?['content'];
        if (text is String && text.isNotEmpty) yield ByokDelta(text);
      }

      final usage = decoded['usage'];
      if (usage is Map<String, dynamic> && !usageEmitted) {
        final input = (usage['prompt_tokens'] as num?)?.toInt() ?? 0;
        final output = (usage['completion_tokens'] as num?)?.toInt() ?? 0;
        if (input > 0 || output > 0) {
          usageEmitted = true;
          yield ByokUsageEvent(ByokUsage(
            inputTokens: input,
            outputTokens: output,
            costUsd: estimateCost(entry.model, input, output),
          ));
        }
      }
    }

    yield ByokDoneEvent(finishReason);
  }

  // ------------------------------------------------------------ Anthropic ---

  Stream<ByokEvent> _streamAnthropic(
    VaultKeyEntry entry,
    List<ByokMessage> messages,
    String systemPrompt,
  ) async* {
    final uri = Uri.parse('${entry.endpoint}/messages');
    final request = http.Request('POST', uri)
      ..headers.addAll({
        'Content-Type': 'application/json',
        'x-api-key': entry.apiKey,
        'anthropic-version': '2023-06-01',
        'Accept': 'text/event-stream',
      })
      ..body = json.encode({
        'model': entry.model,
        'max_tokens': 2048,
        'system': systemPrompt,
        'stream': true,
        'messages': messages.map((m) => m.toOpenAi()).toList(),
      });

    final response = await _client.send(request);
    if (response.statusCode != 200) {
      final body = await response.stream.bytesToString();
      yield ByokErrorEvent(classifyIssue(entry.provider, response.statusCode, body));
      return;
    }

    var input = 0;
    var output = 0;
    String? finishReason;

    await for (final line
        in response.stream.transform(utf8.decoder).transform(const LineSplitter())) {
      if (!line.startsWith('data:')) continue;
      final payload = line.substring(5).trim();
      if (payload.isEmpty) continue;
      final decoded = json.decode(payload);
      if (decoded is! Map<String, dynamic>) continue;

      switch (decoded['type']) {
        case 'content_block_delta':
          final delta = decoded['delta'] as Map<String, dynamic>?;
          final text = delta?['text'];
          if (text is String && text.isNotEmpty) yield ByokDelta(text);
          break;
        case 'message_start':
          final message = decoded['message'] as Map<String, dynamic>?;
          final usage = message?['usage'] as Map<String, dynamic>?;
          input = (usage?['input_tokens'] as num?)?.toInt() ?? input;
          break;
        case 'message_delta':
          final usage = decoded['usage'] as Map<String, dynamic>?;
          output = (usage?['output_tokens'] as num?)?.toInt() ?? output;
          finishReason = (decoded['delta'] as Map<String, dynamic>?)?['stop_reason'] as String? ??
              finishReason;
          break;
        default:
          break;
      }
    }

    if (input > 0 || output > 0) {
      yield ByokUsageEvent(ByokUsage(
        inputTokens: input,
        outputTokens: output,
        costUsd: estimateCost(entry.model, input, output),
      ));
    }
    yield ByokDoneEvent(finishReason);
  }

  /// "Test connection": lists live models and, where the provider exposes one,
  /// the account balance.
  Future<ByokProbeResult> probe(VaultKeyEntry entry) async {
    final started = DateTime.now();
    final meta = metaForProvider(entry.provider);
    try {
      final Uri uri;
      final Map<String, String> headers;
      if (entry.provider == VaultProvider.gemini) {
        uri = Uri.parse('${entry.endpoint}/models?pageSize=100');
        headers = {'x-goog-api-key': entry.apiKey};
      } else if (entry.provider == VaultProvider.anthropic) {
        uri = Uri.parse('${entry.endpoint}/models');
        headers = {'x-api-key': entry.apiKey, 'anthropic-version': '2023-06-01'};
      } else {
        uri = Uri.parse('${entry.endpoint}/models');
        headers = {'Authorization': 'Bearer ${entry.apiKey}'};
      }

      final response = await _client.get(uri, headers: headers);
      final latency = DateTime.now().difference(started).inMilliseconds;

      if (response.statusCode != 200) {
        return ByokProbeResult(
          ok: false,
          latencyMs: latency,
          issue: classifyIssue(entry.provider, response.statusCode, response.body),
        );
      }

      final decoded = json.decode(response.body);
      final models = <String>[];
      if (decoded is Map<String, dynamic>) {
        final raw = decoded['models'] ?? decoded['data'];
        if (raw is List) {
          for (final item in raw) {
            if (item is Map<String, dynamic>) {
              final id = item['name'] ?? item['id'];
              if (id is String) {
                models.add(id.replaceFirst('models/', ''));
              }
            }
          }
        }
      }

      String? balanceLabel;
      String? balanceDetail;
      if (entry.provider == VaultProvider.deepseek) {
        try {
          final balanceRes = await _client.get(
            Uri.parse('${entry.endpoint}/user/balance'),
            headers: {'Authorization': 'Bearer ${entry.apiKey}'},
          );
          if (balanceRes.statusCode == 200) {
            final balance = json.decode(balanceRes.body) as Map<String, dynamic>;
            final infos = balance['balance_infos'];
            if (infos is List && infos.isNotEmpty) {
              final info = infos.first as Map<String, dynamic>;
              final currency = info['currency'] ?? 'USD';
              final total = info['total_balance'] ?? '0';
              balanceLabel = '\$$total $currency';
              balanceDetail =
                  'granted ${info['granted_balance'] ?? '0'} • topped up ${info['topped_up_balance'] ?? '0'}';
            }
          }
        } catch (_) {}
      } else if (entry.provider == VaultProvider.gemini) {
        balanceLabel = 'not exposed';
        balanceDetail = 'Google bills AI Studio usage in the Cloud console.';
      }

      return ByokProbeResult(
        ok: true,
        latencyMs: latency,
        models: models,
        balanceLabel: balanceLabel,
        balanceDetail: balanceDetail,
      );
    } catch (err) {
      return ByokProbeResult(
        ok: false,
        latencyMs: DateTime.now().difference(started).inMilliseconds,
        issue: ByokIssue(
          code: 'network',
          title: '${meta.label} unreachable',
          message: err.toString(),
          hint: 'Check the device connection and retry the test.',
        ),
      );
    }
  }
}

/// Classifies a provider HTTP failure into the same vocabulary the desktop
/// diagnostics use, so mobile and desktop explain breakage identically.
ByokIssue classifyIssue(VaultProvider provider, int status, String body) {
  final meta = metaForProvider(provider);
  final lower = body.toLowerCase();
  final detail = _providerMessage(body);

  if (status == 402 ||
      RegExp(r'prepay|credits (are|were) depleted|insufficient (credits|balance)|payment required')
          .hasMatch(lower)) {
    return ByokIssue(
      code: 'insufficient-credits',
      title: '${meta.label} account is out of credits',
      message: detail,
      hint: provider == VaultProvider.gemini
          ? 'Top up the AI Studio project (prepaid credits), then re-run Test connection.'
          : 'Top up the provider account, or switch provider in the vault.',
      docsUrl: provider == VaultProvider.gemini
          ? 'https://ai.studio/projects'
          : meta.consoleUrl,
    );
  }

  if (RegExp(r'api key not valid|invalid api key|incorrect api key|invalid_api_key')
      .hasMatch(lower)) {
    return ByokIssue(
      code: 'invalid-key',
      title: '${meta.label} rejected the API key',
      message: detail,
      hint: 'Open the Key Vault, run Test, and paste a fresh key if it fails.',
      docsUrl: meta.consoleUrl,
    );
  }

  if (status == 401 || status == 403) {
    return ByokIssue(
      code: 'invalid-key',
      title: '${meta.label} rejected the API key',
      message: detail,
      hint: 'Verify the key has access to this model in the provider console.',
      docsUrl: meta.consoleUrl,
    );
  }

  if (status == 429) {
    final exhausted = RegExp(r'quota|billing|daily limit').hasMatch(lower);
    return ByokIssue(
      code: exhausted ? 'quota-exhausted' : 'rate-limit',
      title: exhausted ? '${meta.label} quota exhausted' : '${meta.label} is rate limiting',
      message: detail,
      hint: exhausted
          ? 'Wait for the quota window to reset, or switch provider.'
          : 'Pause briefly and retry.',
      docsUrl: meta.consoleUrl,
    );
  }

  if (status == 404 || RegExp(r'model.*(not found|unsupported|does not exist)').hasMatch(lower)) {
    return ByokIssue(
      code: 'model-unavailable',
      title: '${meta.label} cannot serve this model',
      message: detail,
      hint: 'Pick another model in the chat selector — live models are listed by Test.',
      docsUrl: meta.consoleUrl,
    );
  }

  if (status >= 500) {
    return ByokIssue(
      code: 'provider-outage',
      title: '${meta.label} is failing upstream',
      message: detail,
      hint: 'This is on the provider side; retry shortly.',
      docsUrl: meta.consoleUrl,
    );
  }

  return ByokIssue(
    code: 'unknown',
    title: '${meta.label} request failed (HTTP $status)',
    message: detail,
    hint: 'Run Test connection in the Key Vault for a full diagnosis.',
    docsUrl: meta.consoleUrl,
  );
}

/// Extracts `error.message`, `message` or the raw body, redacting key shapes.
String _providerMessage(String body) {
  try {
    final decoded = json.decode(body);
    if (decoded is Map<String, dynamic>) {
      final error = decoded['error'];
      if (error is Map<String, dynamic> && error['message'] is String) {
        return _redact(error['message'] as String);
      }
      if (error is String) return _redact(error);
      if (decoded['message'] is String) return _redact(decoded['message'] as String);
    }
  } catch (_) {}
  final trimmed = body.trim();
  return trimmed.isEmpty ? 'The provider returned an empty response.' : _redact(trimmed);
}

String _redact(String message) => message
    .replaceAll(RegExp(r'AIza[0-9A-Za-z\-_]{10,}'), '[redacted]')
    .replaceAll(RegExp(r'sk-[0-9A-Za-z\-_]{10,}'), '[redacted]')
    .replaceAll(RegExp(r'AQ\.[0-9A-Za-z\-_.]{10,}'), '[redacted]');

