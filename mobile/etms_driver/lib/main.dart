import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'api.dart';
import 'location.dart';
import 'outbox.dart';

/// ZeniaFleets ETMS — Driver app (Phase 1 skeleton).
/// Screens: phone-OTP login, duty list, trip manifest with per-stop dual-OTP
/// boarding + no-show, start/end, and panic. Wired to the frozen /drv/v1
/// contract. Background GPS streaming + a durable native outbox are the next
/// Phase 1 task (see README).
void main() => runApp(const EtmsDriverApp());

final api = Api();
const brand = Color(0xFFF94F10);

Color hexColor(String? s, Color fallback) {
  if (s == null || s.isEmpty) return fallback;
  var h = s.replaceAll('#', '');
  if (h.length == 6) h = 'FF$h';
  final v = int.tryParse(h, radix: 16);
  return v == null ? fallback : Color(v);
}

class BrandMark extends StatelessWidget {
  final double size;
  const BrandMark({super.key, this.size = 56});
  @override
  Widget build(BuildContext context) {
    final logo = api.brand['logo'] as String?;
    final color = hexColor(api.brand['primary_color'] as String?, brand);
    if (logo != null && logo.contains(',')) {
      try { return Image.memory(base64Decode(logo.split(',').last), height: size); } catch (_) {}
    }
    return Icon(Icons.local_taxi, color: color, size: size);
  }
}

class PoweredBy extends StatelessWidget {
  const PoweredBy({super.key});
  @override
  Widget build(BuildContext context) {
    if (api.brand['powered_by'] == false) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Text('powered by ZeniaFleets', textAlign: TextAlign.center, style: TextStyle(color: Colors.grey.shade500, fontSize: 12)),
    );
  }
}

class EtmsDriverApp extends StatefulWidget {
  const EtmsDriverApp({super.key});
  @override
  State<EtmsDriverApp> createState() => _EtmsDriverAppState();
}

class _EtmsDriverAppState extends State<EtmsDriverApp> {
  @override
  void initState() {
    super.initState();
    api.loadBranding().then((_) { if (mounted) setState(() {}); });
  }

  @override
  Widget build(BuildContext context) {
    final seed = hexColor(api.brand['primary_color'] as String?, brand);
    final name = (api.brand['product_name'] as String?) ?? 'ZeniaFleets Driver';
    return MaterialApp(
      title: name,
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: seed), useMaterial3: true),
      home: const Root(),
    );
  }
}

/// Restore a saved driver session before choosing a screen.
class Root extends StatefulWidget {
  const Root({super.key});
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  late final Future<bool> _restore = api.restore();
  @override
  Widget build(BuildContext context) {
    return FutureBuilder<bool>(
      future: _restore,
      builder: (_, snap) {
        if (!snap.hasData) return const Scaffold(body: Center(child: CircularProgressIndicator()));
        return snap.data == true ? const DutyScreen() : const LoginScreen();
      },
    );
  }
}

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _phone = TextEditingController();
  final _otp = TextEditingController();
  bool _otpSent = false, _busy = false;
  String? _error;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const BrandMark(size: 64),
              const SizedBox(height: 12),
              Text((api.brand['product_name'] as String?) ?? 'ZeniaFleets Driver', textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
              if (api.brand['tagline'] != null) ...[
                const SizedBox(height: 4),
                Text(api.brand['tagline'] as String, textAlign: TextAlign.center, style: TextStyle(color: Colors.grey.shade600)),
              ],
              const SizedBox(height: 32),
              TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'Mobile number', border: OutlineInputBorder())),
              if (_otpSent) ...[
                const SizedBox(height: 12),
                TextField(controller: _otp, keyboardType: TextInputType.number, maxLength: 6, // QA-2026-11 P0-11: 6-digit login code
                  decoration: const InputDecoration(labelText: '6-digit OTP', border: OutlineInputBorder())),
              ],
              if (_error != null) ...[const SizedBox(height: 12), Text(_error!, style: const TextStyle(color: Colors.red))],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _busy
                    ? null
                    : () async {
                        setState(() { _busy = true; _error = null; });
                        try {
                          if (!_otpSent) {
                            await api.requestOtp(_phone.text.trim());
                            setState(() => _otpSent = true);
                          } else {
                            final nav = Navigator.of(context);
                            await api.verifyOtp(_phone.text.trim(), _otp.text.trim(), choose: (choices) => showDialog<int>(
                              context: context,
                              builder: (ctx) => SimpleDialog(
                                title: const Text('Choose your company'),
                                children: [
                                  for (var i = 0; i < choices.length; i++)
                                    SimpleDialogOption(
                                      onPressed: () => Navigator.of(ctx).pop(i),
                                      child: Text((choices[i]['tenant_name'] ?? 'Company ${choices[i]['tenant_id']}').toString()),
                                    ),
                                ],
                              ),
                            ));
                            if (mounted) {
                              nav.pushReplacement(MaterialPageRoute(builder: (_) => const DutyScreen()));
                            }
                          }
                        } on Exception catch (e) {
                          setState(() => _error = e.toString());
                        } finally {
                          if (mounted) setState(() => _busy = false);
                        }
                      },
                child: Text(_busy ? 'Please wait...' : (_otpSent ? 'Verify & start duty' : 'Send OTP')),
              ),
              const PoweredBy(),
            ],
          ),
        ),
      ),
    );
  }
}

class DutyScreen extends StatefulWidget {
  const DutyScreen({super.key});
  @override
  State<DutyScreen> createState() => _DutyScreenState();
}

class _DutyScreenState extends State<DutyScreen> {
  List<dynamic> _trips = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      _trips = await api.dutyToday();
    } catch (_) {
      // skeleton: endpoints arrive with the /drv/v1 backend mount
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text("Today's duty"), backgroundColor: brand, foregroundColor: Colors.white, actions: [
        IconButton(onPressed: () async { final nav = Navigator.of(context); await api.logout(); nav.pushReplacement(MaterialPageRoute(builder: (_) => const LoginScreen())); }, icon: const Icon(Icons.logout), tooltip: 'Sign out'),
      ]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _trips.isEmpty
                ? const Center(child: Text('No assigned trips.'))
                : ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      for (final t in _trips)
                        Card(
                          child: ListTile(
                            leading: const Icon(Icons.route, color: brand),
                            title: Text('Trip #${t['id']}  ·  ${t['direction']}'),
                            subtitle: Text('${t['ride_date']}  ·  ${t['status']}'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () => Navigator.of(context).push(
                                MaterialPageRoute(builder: (_) => TripScreen(tripId: t['id'] as int))),
                          ),
                        ),
                    ],
                  ),
      ),
    );
  }
}

class TripScreen extends StatefulWidget {
  final int tripId;
  const TripScreen({super.key, required this.tripId});
  @override
  State<TripScreen> createState() => _TripScreenState();
}

class _TripScreenState extends State<TripScreen> {
  Map<String, dynamic>? _trip;
  List<dynamic> _stops = [];
  bool _loading = true;
  final Outbox _gpsOutbox = Outbox('drv_gps');
  Timer? _gpsTimer;

  @override
  void initState() {
    super.initState();
    _load();
    // Stream location every 15s into the durable outbox, then try to flush it.
    // Pings survive a dead zone or an app restart and go up when back online.
    _gpsTimer = Timer.periodic(const Duration(seconds: 15), (_) async {
      final loc = await LocationService.current();
      if (loc != null) {
        await _gpsOutbox.add({'trip_id': widget.tripId, 'lat': loc.lat, 'lng': loc.lng, 'recorded_at': DateTime.now().toUtc().toIso8601String()});
      }
      await _gpsOutbox.flush((batch) async { try { await api.gps(batch); return true; } catch (_) { return false; } });
    });
  }

  @override
  void dispose() {
    _gpsTimer?.cancel();
    super.dispose();
  }

  Future<({double lat, double lng})> _loc() async {
    final l = await LocationService.current();
    return (lat: l?.lat ?? 0, lng: l?.lng ?? 0);
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final m = await api.manifest(widget.tripId);
      _trip = m['trip'] as Map<String, dynamic>?;
      _stops = m['stops'] as List<dynamic>? ?? [];
    } catch (_) {}
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _board(int stopId) async {
    final otp = await _ask('Enter the passenger boarding OTP', keyboard: TextInputType.number);
    if (otp == null) return;
    try {
      final l = await _loc();
      await api.board(stopId, otp, l.lat, l.lng);
      await _load();
    } catch (e) {
      _toast('$e');
    }
  }

  Future<void> _noShow(int stopId) async {
    try {
      final l = await _loc();
      final r = await api.noShow(stopId, 'not at pickup', l.lat, l.lng);
      if (r['waiting'] == true) {
        _toast('Wait timer started. Try again after the wait window.');
      } else {
        await _load();
      }
    } catch (e) {
      _toast('$e');
    }
  }

  Future<void> _panic() async {
    try {
      final l = await _loc();
      final id = await api.panic(widget.tripId, l.lat, l.lng);
      _toast('Panic raised (#$id). Control room alerted.');
    } catch (e) {
      _toast('$e');
    }
  }

  void _toast(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  Future<String?> _ask(String title, {TextInputType? keyboard}) async {
    final c = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(title),
        content: TextField(controller: c, keyboardType: keyboard, autofocus: true),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, c.text.trim()), child: const Text('OK')),
        ],
      ),
    );
  }

  Color _statusColor(String s) {
    switch (s) {
      case 'boarded':
        return Colors.green;
      case 'no_show':
        return Colors.red;
      case 'dropped':
        return Colors.blueGrey;
      default:
        return Colors.orange;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('Trip #${widget.tripId}'),
        backgroundColor: brand,
        foregroundColor: Colors.white,
        actions: [IconButton(onPressed: _panic, icon: const Icon(Icons.sos), tooltip: 'Panic')],
      ),
      bottomNavigationBar: _loading
          ? null
          : Padding(
              padding: const EdgeInsets.all(12),
              child: Row(children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () async { final l = await _loc(); await api.startTrip(widget.tripId, l.lat, l.lng, 0); },
                    icon: const Icon(Icons.play_arrow),
                    label: const Text('Start'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: FilledButton.icon(
                    onPressed: () async {
                      final nav = Navigator.of(context);
                      final l = await _loc();
                      await api.endTrip(widget.tripId, l.lat, l.lng, 0);
                      if (mounted) nav.pop();
                    },
                    icon: const Icon(Icons.flag),
                    label: const Text('End trip'),
                  ),
                ),
              ]),
            ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (_trip != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      '${_trip!['direction']}  ·  ${_trip!['ride_date']}  ·  ${_trip!['status']}',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                for (final s in _stops)
                  Card(
                    child: ListTile(
                      leading: CircleAvatar(backgroundColor: brand, child: Text('${s['seq']}', style: const TextStyle(color: Colors.white))),
                      title: Text(s['point_addr']?.toString() ?? 'Stop ${s['seq']}'),
                      subtitle: Text('${s['kind']}  ·  ${s['boarding_status']}',
                          style: TextStyle(color: _statusColor(s['boarding_status']?.toString() ?? 'pending'))),
                      trailing: s['boarding_status'] == 'pending'
                          ? Row(mainAxisSize: MainAxisSize.min, children: [
                              IconButton(onPressed: () => _board(s['id'] as int), icon: const Icon(Icons.check_circle, color: Colors.green), tooltip: 'Board'),
                              IconButton(onPressed: () => _noShow(s['id'] as int), icon: const Icon(Icons.cancel, color: Colors.red), tooltip: 'No-show'),
                            ])
                          : null,
                    ),
                  ),
              ],
            ),
    );
  }
}
