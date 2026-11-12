import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The auth token lives in the platform keystore/keychain, not plain prefs, so
/// it survives restarts without being readable by other apps or a backup dump.
class Session {
  static const _store = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );
  static const _key = 'etms_emp_token';

  static Future<void> save(String token) => _store.write(key: _key, value: token);
  static Future<String?> read() => _store.read(key: _key);
  static Future<void> clear() => _store.delete(key: _key);
}
