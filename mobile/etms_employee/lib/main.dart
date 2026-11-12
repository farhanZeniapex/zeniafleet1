import 'dart:convert';
import 'package:flutter/material.dart';
import 'api.dart';
import 'location.dart';

/// ZeniaFleets ETMS — Employee app (Phase 1 skeleton).
/// Screens: phone-OTP login, home (roster + active trip with track / boarding
/// OTP / SOS / safe-reach). Wired to the frozen /emp/v1 contract.
void main() => runApp(const EtmsEmployeeApp());

final api = Api();
const brand = Color(0xFFF94F10);

Color hexColor(String? s, Color fallback) {
  if (s == null || s.isEmpty) return fallback;
  var h = s.replaceAll('#', '');
  if (h.length == 6) h = 'FF$h';
  final v = int.tryParse(h, radix: 16);
  return v == null ? fallback : Color(v);
}

/// A small brand header (operator logo or a fallback icon) used on the login
/// and other chrome. Reads api.brand loaded at launch.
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
    return Icon(Icons.directions_bus_filled, color: color, size: size);
  }
}

class EtmsEmployeeApp extends StatefulWidget {
  const EtmsEmployeeApp({super.key});
  @override
  State<EtmsEmployeeApp> createState() => _EtmsEmployeeAppState();
}

class _EtmsEmployeeAppState extends State<EtmsEmployeeApp> {
  @override
  void initState() {
    super.initState();
    api.loadBranding().then((_) { if (mounted) setState(() {}); });
  }

  @override
  Widget build(BuildContext context) {
    final seed = hexColor(api.brand['primary_color'] as String?, brand);
    final name = (api.brand['product_name'] as String?) ?? 'ZeniaFleets Commute';
    return MaterialApp(
      title: name,
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorScheme: ColorScheme.fromSeed(seedColor: seed), useMaterial3: true),
      home: const Root(),
    );
  }
}

/// "powered by ZeniaFleets", shown unless the operator turned it off.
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

/// Restore a saved session before deciding which screen to show.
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
        return snap.data == true ? const HomeScreen() : const LoginScreen();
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
  bool _otpSent = false;
  bool _busy = false;
  String? _error;

  Future<void> _run(Future<void> Function() action) async {
    setState(() { _busy = true; _error = null; });
    try {
      await action();
    } on Exception catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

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
              Text((api.brand['product_name'] as String?) ?? 'ZeniaFleets Commute',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.headlineSmall),
              if (api.brand['tagline'] != null) ...[
                const SizedBox(height: 4),
                Text(api.brand['tagline'] as String, textAlign: TextAlign.center, style: TextStyle(color: Colors.grey.shade600)),
              ],
              const SizedBox(height: 32),
              TextField(
                controller: _phone,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: 'Mobile number', border: OutlineInputBorder()),
              ),
              if (_otpSent) ...[
                const SizedBox(height: 12),
                TextField(
                  controller: _otp,
                  keyboardType: TextInputType.number,
                  maxLength: 6, // QA-2026-11 P0-11: 6-digit login code
                  decoration: const InputDecoration(labelText: '6-digit OTP', border: OutlineInputBorder()),
                ),
              ],
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: const TextStyle(color: Colors.red)),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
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
                              nav.pushReplacement(
                                  MaterialPageRoute(builder: (_) => const HomeScreen()));
                            }
                          }
                        }),
                child: Text(_busy ? 'Please wait...' : (_otpSent ? 'Verify & continue' : 'Send OTP')),
              ),
              const PoweredBy(),
            ],
          ),
        ),
      ),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  Map<String, dynamic>? _trip;
  List<dynamic> _roster = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final now = DateTime.now();
      final from = now.toIso8601String().substring(0, 10);
      final to = now.add(const Duration(days: 7)).toIso8601String().substring(0, 10);
      _trip = await api.activeTrip();
      _roster = await api.roster(from, to);
    } catch (_) {
      // skeleton: endpoints arrive with the /emp/v1 backend mount
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _sos() async {
    try {
      final loc = await LocationService.current();
      final id = await api.sos(_trip?['id'] as int?, loc?.lat ?? 0, loc?.lng ?? 0);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('SOS raised (#$id). Control room notified.'), backgroundColor: Colors.red));
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _logout() async {
    await api.logout();
    if (mounted) Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const LoginScreen()));
  }

  @override
  Widget build(BuildContext context) {
    final name = api.employee?['name'] ?? 'there';
    return Scaffold(
      appBar: AppBar(title: Text('Hi, $name'), backgroundColor: brand, foregroundColor: Colors.white, actions: [IconButton(onPressed: _logout, icon: const Icon(Icons.logout), tooltip: 'Sign out')]),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _sos,
        backgroundColor: Colors.red,
        icon: const Icon(Icons.sos),
        label: const Text('SOS'),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  if (_trip != null) _ActiveTripCard(trip: _trip!),
                  const SizedBox(height: 12),
                  Text('Your roster', style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 8),
                  if (_roster.isEmpty)
                    const Padding(padding: EdgeInsets.all(16), child: Text('No upcoming trips.')),
                  for (final r in _roster)
                    Card(
                      child: ListTile(
                        leading: const Icon(Icons.event_seat, color: brand),
                        title: Text('${r['ride_date']}  ·  ${r['direction']}'),
                        subtitle: Text('Status: ${r['status']}'),
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}

class _ActiveTripCard extends StatelessWidget {
  final Map<String, dynamic> trip;
  const _ActiveTripCard({required this.trip});

  @override
  Widget build(BuildContext context) {
    return Card(
      color: brand.withValues(alpha: 0.06),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Icon(Icons.local_taxi, color: brand),
              const SizedBox(width: 8),
              Text('Active trip', style: Theme.of(context).textTheme.titleMedium),
            ]),
            const SizedBox(height: 8),
            Text('Vehicle: ${trip['vehicle_label'] ?? '-'}'),
            Text('Status: ${trip['status'] ?? '-'}'),
            const SizedBox(height: 12),
            Wrap(spacing: 8, children: [
              OutlinedButton.icon(
                onPressed: () async {
                  final otp = await api.boardingOtp(trip['id'] as int);
                  if (context.mounted) {
                    showDialog(
                        context: context,
                        builder: (_) => AlertDialog(
                              title: const Text('Boarding OTP'),
                              content: Text(otp, style: Theme.of(context).textTheme.displaySmall),
                              actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close'))],
                            ));
                  }
                },
                icon: const Icon(Icons.pin),
                label: const Text('Boarding OTP'),
              ),
              OutlinedButton.icon(
                onPressed: () => api.safeReach(trip['id'] as int),
                icon: const Icon(Icons.home),
                label: const Text('Reached safely'),
              ),
            ]),
          ],
        ),
      ),
    );
  }
}
