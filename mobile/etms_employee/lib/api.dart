import 'dart:convert';
import 'package:http/http.dart' as http;
import 'session.dart';

/// Client for the ETMS employee API (frozen contract: /emp/v1).
/// Base URL is compile-time overridable: --dart-define=ETMS_BASE=https://api...
/// Default targets the Android emulator's host loopback (10.0.2.2).
class Api {
  static String baseUrl = const String.fromEnvironment(
    'ETMS_BASE',
    // production by default; override for local dev with
    // --dart-define=ETMS_BASE=http://10.0.2.2:5055/emp/v1
    defaultValue: 'https://fleets.zeniafleets.com/emp/v1',
  );

  String? token;
  Map<String, dynamic>? employee;
  Map<String, dynamic> brand = {};

  /// Public white-label branding for this deployment (operator logo, product
  /// name, colour). Resolved by the API from the request host / default.
  Future<void> loadBranding() async {
    try {
      final origin = baseUrl.replaceFirst(RegExp(r'/emp/v1/?$'), '');
      final r = await http.get(Uri.parse('$origin/branding'));
      final j = jsonDecode(r.body) as Map<String, dynamic>;
      if (j['ok'] == true && j['branding'] is Map) brand = (j['branding'] as Map).cast<String, dynamic>();
    } catch (_) {/* keep defaults */}
  }

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
      };

  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body) async {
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
    employee = j['employee'] as Map<String, dynamic>?;
    if (token != null) await Session.save(token!);
    return employee ?? {};
  }

  /// Restore a saved session on launch; returns true if a token was present.
  Future<bool> restore() async {
    token = await Session.read();
    if (token == null) return false;
    try { employee = (await _get('/me'))['employee'] as Map<String, dynamic>?; return true; }
    catch (_) { await logout(); return false; }
  }

  Future<void> logout() async { token = null; employee = null; await Session.clear(); }

  /// Register a push device token (FCM/APNs) once the app has one.
  Future<void> pushRegister(String deviceToken) => _post('/push/register', {'token': deviceToken});

  // ---- roster + trips ----
  Future<List<dynamic>> roster(String from, String to) async =>
      (await _get('/roster?from=$from&to=$to'))['roster'] as List<dynamic>;

  Future<Map<String, dynamic>?> activeTrip() async =>
      (await _get('/trips/active'))['trip'] as Map<String, dynamic>?;

  Future<Map<String, dynamic>> track(int tripId) => _get('/trips/$tripId/track');

  Future<String> boardingOtp(int tripId) async =>
      (await _get('/trips/$tripId/otp'))['otp'].toString();

  Future<void> notComing(int tripId, int stopId) =>
      _post('/trips/$tripId/not-coming', {'stop_id': stopId});

  Future<void> feedback(int tripId, int rating) =>
      _post('/trips/$tripId/feedback', {'rating': rating});

  Future<void> safeReach(int tripId) =>
      _post('/trips/$tripId/safe-reach', {'confirmed': true});

  // ---- safety ----
  Future<int> sos(int? tripId, double lat, double lng) async =>
      (await _post('/sos', {'trip_id': tripId, 'lat': lat, 'lng': lng}))['sos_id'] as int;
}

class ApiException implements Exception {
  final String message;
  final String? code;
  ApiException(this.message, [this.code]);
  @override
  String toString() => message;
}
