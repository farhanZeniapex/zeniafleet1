import 'dart:convert';
import 'package:http/http.dart' as http;
import 'session.dart';

/// Client for the ETMS driver API (frozen contract: /drv/v1).
/// Base URL overridable: --dart-define=ETMS_BASE=https://api...
class Api {
  static String baseUrl = const String.fromEnvironment(
    'ETMS_BASE',
    // production by default; override for local dev with
    // --dart-define=ETMS_BASE=http://10.0.2.2:5055/drv/v1
    defaultValue: 'https://fleets.zeniafleets.com/drv/v1',
  );

  String? token;
  Map<String, dynamic>? driver;
  Map<String, dynamic> brand = {};

  /// Public white-label branding for this deployment (operator logo, name, colour).
  Future<void> loadBranding() async {
    try {
      final origin = baseUrl.replaceFirst(RegExp(r'/drv/v1/?$'), '');
      final r = await http.get(Uri.parse('$origin/branding'));
      final j = jsonDecode(r.body) as Map<String, dynamic>;
      if (j['ok'] == true && j['branding'] is Map) brand = (j['branding'] as Map).cast<String, dynamic>();
    } catch (_) {/* keep defaults */}
  }

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
      };

  Future<Map<String, dynamic>> _post(String path, dynamic body) async {
    final r = await http.post(Uri.parse('$baseUrl$path'), headers: _headers, body: jsonEncode(body));
    return _decode(r);
  }

  Future<Map<String, dynamic>> _get(String path) async {
    final r = await http.get(Uri.parse('$baseUrl$path'), headers: _headers);
    return _decode(r);
  }

  Map<String, dynamic> _decode(http.Response r) {
    final j = jsonDecode(r.body) as Map<String, dynamic>;
    if (j['ok'] != true) {
      throw ApiException(j['message']?.toString() ?? 'Request failed (${r.statusCode})', j['code']?.toString());
    }
    return j;
  }

  // ---- auth ----
  Future<void> requestOtp(String phone) => _post('/auth/request-otp', {'phone': phone});

  /// QA-2026-11: the code is 6 digits. A number registered with more than one
  /// company comes back as a chooser (`choose_tenant` + `choices`); [choose]
  /// picks one and its token is used.
  Future<Map<String, dynamic>> verifyOtp(String phone, String otp,
      {Future<int?> Function(List<Map<String, dynamic>> choices)? choose}) async {
    final code = otp.replaceAll(RegExp(r'\D'), '');
    if (code.length != 6) throw ApiException('Enter the 6-digit code', 'BAD_OTP_FORMAT');
    var j = await _post('/auth/verify-otp', {'phone': phone, 'otp': code});
    if (j['choose_tenant'] == true && j['choices'] is List) {
      final choices = (j['choices'] as List).cast<Map<String, dynamic>>();
      final idx = choose == null ? null : await choose(choices);
      if (idx == null || idx < 0 || idx >= choices.length) throw ApiException('Choose a company to continue', 'CHOOSE_COMPANY');
      j = choices[idx];
    }
    token = j['token'] as String?;
    driver = j['driver'] as Map<String, dynamic>?;
    if (token != null) await Session.save(token!);
    return driver ?? {};
  }

  /// Restore a saved session on launch; validates by hitting the duty feed.
  Future<bool> restore() async {
    token = await Session.read();
    if (token == null) return false;
    try { await _get('/duty/today'); return true; }
    catch (_) { await logout(); return false; }
  }

  Future<void> logout() async { token = null; driver = null; await Session.clear(); }

  Future<void> pushRegister(String deviceToken) => _post('/push/register', {'token': deviceToken});

  // ---- duty + trip ----
  Future<List<dynamic>> dutyToday() async => (await _get('/duty/today'))['trips'] as List<dynamic>;

  Future<Map<String, dynamic>> manifest(int tripId) => _get('/trips/$tripId/manifest');

  Future<void> startTrip(int tripId, double lat, double lng, num odoKm) =>
      _post('/trips/$tripId/start', {'lat': lat, 'lng': lng, 'odo_km': odoKm});

  Future<Map<String, dynamic>> board(int stopId, String otp, double lat, double lng) =>
      _post('/stops/$stopId/board', {'otp': otp, 'lat': lat, 'lng': lng});

  Future<Map<String, dynamic>> noShow(int stopId, String reason, double lat, double lng) =>
      _post('/stops/$stopId/no-show', {'reason': reason, 'lat': lat, 'lng': lng});

  Future<void> endTrip(int tripId, double lat, double lng, num odoKm) =>
      _post('/trips/$tripId/end', {'lat': lat, 'lng': lng, 'odo_km': odoKm});

  /// Batch GPS from the native outbox (see README: durable outbox is a Phase 1 task).
  Future<void> gps(List<Map<String, dynamic>> pings) => _post('/gps', pings);

  Future<int> panic(int? tripId, double lat, double lng) async =>
      (await _post('/panic', {'trip_id': tripId, 'lat': lat, 'lng': lng}))['sos_id'] as int;
}

class ApiException implements Exception {
  final String message;
  final String? code;
  ApiException(this.message, [this.code]);
  @override
  String toString() => message;
}
