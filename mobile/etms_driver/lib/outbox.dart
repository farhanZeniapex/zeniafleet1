import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

/// A durable FIFO outbox. Items are persisted, so queued actions (an SOS raised
/// in a dead zone, a GPS batch) survive connectivity gaps and app restarts.
/// flush() drains it only when the server confirms acceptance.
class Outbox {
  final String key;
  Outbox(this.key);

  Future<List<Map<String, dynamic>>> _read() async {
    final p = await SharedPreferences.getInstance();
    final raw = p.getStringList(key) ?? [];
    return raw.map((s) => jsonDecode(s) as Map<String, dynamic>).toList();
  }

  Future<void> _write(List<Map<String, dynamic>> items) async {
    final p = await SharedPreferences.getInstance();
    await p.setStringList(key, items.map((e) => jsonEncode(e)).toList());
  }

  Future<void> add(Map<String, dynamic> item) async {
    final items = await _read();
    items.add(item);
    await _write(items);
  }

  Future<int> pending() async => (await _read()).length;

  /// send(batch) must return true only when the server accepted the batch;
  /// on false or an exception the items stay queued for the next flush.
  Future<void> flush(Future<bool> Function(List<Map<String, dynamic>> batch) send) async {
    final items = await _read();
    if (items.isEmpty) return;
    bool ok = false;
    try { ok = await send(items); } catch (_) { ok = false; }
    if (ok) await _write([]);
  }
}
