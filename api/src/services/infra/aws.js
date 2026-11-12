"use strict";
/**
 * AWS reads (and the one write) behind the Platform module: Route 53 zones and
 * records, EC2 instances with their addresses and root disks.
 *
 * Credentials come from the SDK's default chain: environment keys, the shared
 * credentials file on a developer Mac, or the instance role in production.
 * Nothing here ever returns a key. When AWS cannot be reached (no credentials,
 * AccessDenied, network) every function throws an AwsUnavailable whose
 * `reason` is a plain sentence, and the routes turn that into
 * { aws: { ok: false, reason } } so the rest of the module keeps working.
 *
 * Tests inject fake clients through setClients() and never call AWS.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const r53 = require("@aws-sdk/client-route-53");
const ec2sdk = require("@aws-sdk/client-ec2");

const ROUTE53_REGION = "us-east-1"; // Route 53 is a global service signed in us-east-1
const DEFAULT_ZONES = "zeniafleets.com,pulpitcabs.com";
const CACHE_MS = 60e3;

class AwsUnavailable extends Error {
  constructor(reason, code) { super(reason); this.name = "AwsUnavailable"; this.reason = reason; this.code = code || null; }
}

const region = () => process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";

let clients = null;
function real() {
  if (!clients) {
    clients = {
      route53: new r53.Route53Client({ region: ROUTE53_REGION }),
      ec2: new ec2sdk.EC2Client({ region: region() }),
    };
  }
  return clients;
}
/** Test hook: { route53: { send }, ec2: { send } }. Pass null to go back to the real SDK. */
function setClients(fake) { clients = fake || null; cache.clear(); }

// ── plain-words errors ───────────────────────────────────────────────────────
/** Provider errors that get their own sentence. Everything else gets the generic one below. */
const KNOWN_ERRORS = [
  [/InvalidChangeBatch/i, "Route 53 did not accept the record change. Check the record in the AWS console and try again.", "InvalidChangeBatch"],
  [/NoSuchHostedZone/i, "Route 53 could not find that hosted zone. Check INFRA_ZONES and the zone ids in the IAM policy.", "NoSuchHostedZone"],
  [/PriorRequestNotComplete|Throttling|TooManyRequests|RequestLimitExceeded/i, "AWS is still busy with an earlier request. Wait a moment and try again.", "Throttled"],
  [/InvalidInput|ValidationError|InvalidParameter/i, "AWS rejected the request as invalid. Check the record name and the address.", "InvalidInput"],
  [/ServiceUnavailable|InternalError|InternalFailure/i, "AWS is temporarily unavailable. Try again in a minute.", "ServiceUnavailable"],
];
const GENERIC_AWS_ERROR = "AWS did not accept the request. Check the server's permissions and try again.";
/** An error code is a short identifier or it is "Unknown"; never provider prose. */
const safeCode = (c) => (/^[A-Za-z0-9_.-]{1,64}$/.test(String(c || "")) ? String(c) : "Unknown");

/**
 * Turns any SDK error into an AwsUnavailable with a plain sentence. The raw
 * provider text (which can carry zone ids, record names and request ids) is
 * logged here and never returned.
 */
function explain(e) {
  const name = e?.name || "";
  const code = e?.Code || e?.code || name;
  const msg = String(e?.message || "");
  if (e instanceof AwsUnavailable) return e;
  if (name === "CredentialsProviderError" || /Could not load credentials/i.test(msg)) {
    return new AwsUnavailable("No AWS credentials were found on this server. Attach the IAM role (or set AWS keys in the environment) and try again.", "NoCredentials");
  }
  if (/AccessDenied|UnauthorizedOperation|AccessDeniedException|not authorized/i.test(code + " " + msg)) {
    return new AwsUnavailable("AWS refused the request (access denied). The server's IAM role is missing a permission from deploy/control-center/iam-infra-policy.json.", "AccessDenied");
  }
  if (/ExpiredToken|RequestExpired/i.test(code + " " + msg)) {
    return new AwsUnavailable("The AWS credentials on this server have expired. Refresh them and try again.", "ExpiredToken");
  }
  if (/InvalidClientTokenId|UnrecognizedClientException|SignatureDoesNotMatch|InvalidAccessKeyId/i.test(code + " " + msg)) {
    return new AwsUnavailable("AWS did not accept the credentials on this server. Check the keys or the IAM role.", "BadCredentials");
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET|TimeoutError|NetworkingError/i.test(code + " " + msg)) {
    return new AwsUnavailable("Could not reach AWS from this server. Check its outbound internet access.", "Network");
  }
  for (const [re, reason, c] of KNOWN_ERRORS) if (re.test(code)) return new AwsUnavailable(reason, c);
  console.error(`[infra/aws] ${safeCode(code)}: ${msg.slice(0, 300)}`);
  return new AwsUnavailable(GENERIC_AWS_ERROR, safeCode(code));
}
const guard = (p) => p.catch((e) => { throw explain(e); });

// ── small TTL cache (AWS calls cost seconds; tabs switch in milliseconds) ───
const cache = new Map();
async function cached(key, fn, { refresh = false } = {}) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}
const forget = (key) => (key ? cache.delete(key) : cache.clear());

// ── zones and records ───────────────────────────────────────────────────────
const norm = (n) => String(n || "").trim().toLowerCase().replace(/\.$/, "");
function allowedZones() {
  return String(process.env.INFRA_ZONES || DEFAULT_ZONES).split(",").map(norm).filter(Boolean);
}

async function listZones({ refresh } = {}) {
  return cached("zones", async () => {
    const want = allowedZones();
    const out = [];
    let Marker;
    do {
      const r = await guard(real().route53.send(new r53.ListHostedZonesCommand(Marker ? { Marker } : {})));
      for (const z of r.HostedZones || []) {
        const name = norm(z.Name);
        if (want.includes(name)) {
          out.push({ id: String(z.Id || "").replace(/^\/hostedzone\//, ""), name, record_count: Number(z.ResourceRecordSetCount) || 0, private: !!z.Config?.PrivateZone });
        }
      }
      Marker = r.IsTruncated ? r.NextMarker : null;
    } while (Marker);
    // keep the configured order so the UI is stable
    out.sort((a, b) => want.indexOf(a.name) - want.indexOf(b.name));
    return out;
  }, { refresh });
}

/** Zone the hostname belongs to (longest allowed suffix), or null. */
function zoneFor(zones, hostname) {
  const h = norm(hostname);
  let best = null;
  for (const z of zones) if (h === z.name || h.endsWith("." + z.name)) if (!best || z.name.length > best.name.length) best = z;
  return best;
}

/** Records of one zone. `zone` is a {id, name} from listZones() or a zone name. */
async function listRecords(zone, { refresh } = {}) {
  const z = typeof zone === "string" ? (await listZones()).find((x) => x.name === norm(zone)) : zone;
  if (!z) throw new AwsUnavailable(`The zone ${typeof zone === "string" ? zone : "?"} is not one this console manages (INFRA_ZONES).`, "ZoneNotAllowed");
  return cached(`records:${z.id}`, async () => {
    const out = [];
    let StartRecordName, StartRecordType, StartRecordIdentifier;
    do {
      const input = { HostedZoneId: z.id, MaxItems: 300 };
      if (StartRecordName) Object.assign(input, { StartRecordName, StartRecordType, ...(StartRecordIdentifier ? { StartRecordIdentifier } : {}) });
      const r = await guard(real().route53.send(new r53.ListResourceRecordSetsCommand(input)));
      for (const s of r.ResourceRecordSets || []) {
        out.push({
          zone: z.name,
          zone_id: z.id,
          name: norm(s.Name).replace(/\\052/g, "*"),
          type: s.Type,
          ttl: s.TTL ?? null,
          values: (s.ResourceRecords || []).map((x) => String(x.Value)),
          alias: s.AliasTarget ? { dns: norm(s.AliasTarget.DNSName), zone_id: s.AliasTarget.HostedZoneId || null } : null,
          set_id: s.SetIdentifier || null,
        });
      }
      if (r.IsTruncated) { StartRecordName = r.NextRecordName; StartRecordType = r.NextRecordType; StartRecordIdentifier = r.NextRecordIdentifier; }
      else StartRecordName = null;
    } while (StartRecordName);
    return out;
  }, { refresh });
}

/** UPSERT one plain A record. → { change_id, status, submitted_at } */
async function changeA(zone, name, ip, ttl = 60) {
  const z = typeof zone === "string" ? (await listZones()).find((x) => x.name === norm(zone)) : zone;
  if (!z) throw new AwsUnavailable("That zone is not one this console manages.", "ZoneNotAllowed");
  const ips = Array.isArray(ip) ? ip : [ip];
  const r = await guard(real().route53.send(new r53.ChangeResourceRecordSetsCommand({
    HostedZoneId: z.id,
    ChangeBatch: {
      Comment: `ZeniaFleets Control Center repoint ${norm(name)}`,
      Changes: [{
        Action: "UPSERT",
        ResourceRecordSet: { Name: norm(name) + ".", Type: "A", TTL: Number(ttl) || 60, ResourceRecords: ips.map((v) => ({ Value: v })) },
      }],
    },
  })));
  forget(`records:${z.id}`);
  const info = r.ChangeInfo || {};
  return { change_id: String(info.Id || "").replace(/^\/change\//, ""), status: info.Status || null, submitted_at: info.SubmittedAt || null };
}

// ── EC2 ─────────────────────────────────────────────────────────────────────
const tag = (inst, key) => (inst.Tags || []).find((t) => t.Key === key)?.Value || "";

/**
 * Every instance in the region: id, Name tag, type, state, public and private
 * IP, whether the public IP is an Elastic IP, zone, root disk GB.
 */
async function instances({ refresh } = {}) {
  return cached("instances", async () => {
    const ec2 = real().ec2;
    const list = [];
    let NextToken;
    do {
      const r = await guard(ec2.send(new ec2sdk.DescribeInstancesCommand(NextToken ? { NextToken } : {})));
      for (const res of r.Reservations || []) for (const i of res.Instances || []) list.push({ ...i, _owner: res.OwnerId || null });
      NextToken = r.NextToken || null;
    } while (NextToken);
    const [addr, vols] = await Promise.all([
      guard(ec2.send(new ec2sdk.DescribeAddressesCommand({}))).catch(() => ({ Addresses: [] })),
      allVolumes(ec2).catch(() => []),
    ]);
    const elastic = new Set((addr.Addresses || []).map((a) => a.PublicIp).filter(Boolean));
    const volSize = new Map(vols.map((v) => [v.VolumeId, Number(v.Size) || null]));
    const out = list.map((i) => {
      const rootDev = i.RootDeviceName;
      const rootVol = (i.BlockDeviceMappings || []).find((b) => b.DeviceName === rootDev)?.Ebs?.VolumeId
        || (i.BlockDeviceMappings || [])[0]?.Ebs?.VolumeId || null;
      return {
        id: i.InstanceId,
        name: tag(i, "Name") || i.InstanceId,
        type: i.InstanceType || null,
        state: i.State?.Name || "unknown",
        public_ip: i.PublicIpAddress || null,
        private_ip: i.PrivateIpAddress || null,
        elastic: !!(i.PublicIpAddress && elastic.has(i.PublicIpAddress)),
        az: i.Placement?.AvailabilityZone || null,
        root_gb: rootVol ? volSize.get(rootVol) ?? null : null,
        launched_at: i.LaunchTime || null,
        account: i._owner,
      };
    });
    // running first, then by name
    out.sort((a, b) => (a.state === "running" ? 0 : 1) - (b.state === "running" ? 0 : 1) || a.name.localeCompare(b.name));
    return { instances: out, unattached_eips: (addr.Addresses || []).filter((a) => !a.InstanceId && !a.NetworkInterfaceId).map((a) => a.PublicIp), account: out[0]?.account || null };
  }, { refresh });
}
async function allVolumes(ec2) {
  const out = [];
  let NextToken;
  do {
    const r = await guard(ec2.send(new ec2sdk.DescribeVolumesCommand(NextToken ? { NextToken } : {})));
    out.push(...(r.Volumes || []));
    NextToken = r.NextToken || null;
  } while (NextToken);
  return out;
}

// ── access status ───────────────────────────────────────────────────────────
/** Where the SDK is most likely taking credentials from. Names only, never values. */
function credentialSource() {
  if (process.env.AWS_ACCESS_KEY_ID) return "environment variables";
  if (process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI || process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI) return "container credentials";
  if (process.env.AWS_WEB_IDENTITY_TOKEN_FILE) return "web identity token";
  const file = process.env.AWS_SHARED_CREDENTIALS_FILE || path.join(os.homedir(), ".aws", "credentials");
  try { if (fs.existsSync(file)) return `shared credentials file (profile ${process.env.AWS_PROFILE || "default"})`; } catch { /* no home dir */ }
  return "instance role (or none)";
}

/**
 * Does AWS access work from here? Checks both services and reports the
 * account id seen on the instances, never a key.
 * → { ok, reason, source, region, account, route53: {ok, reason}, ec2: {ok, reason} }
 */
async function credentialsStatus({ refresh } = {}) {
  const probe = async (fn) => { try { const v = await fn(); return { ok: true, value: v }; } catch (e) { const x = explain(e); return { ok: false, reason: x.reason, code: x.code }; } };
  const [zones, inst] = await Promise.all([probe(() => listZones({ refresh })), probe(() => instances({ refresh }))]);
  const ok = zones.ok && inst.ok;
  return {
    ok,
    reason: ok ? null : (zones.reason || inst.reason),
    code: ok ? null : (zones.code || inst.code),
    source: credentialSource(),
    region: region(),
    account: inst.ok ? inst.value.account : null,
    zones: zones.ok ? zones.value.map((z) => z.name) : [],
    route53: zones.ok ? { ok: true } : { ok: false, reason: zones.reason },
    ec2: inst.ok ? { ok: true } : { ok: false, reason: inst.reason },
  };
}

module.exports = {
  AwsUnavailable, explain, setClients, forget, allowedZones, zoneFor, norm,
  listZones, listRecords, changeA, instances, credentialsStatus, credentialSource,
  ROUTE53_REGION, region, GENERIC_AWS_ERROR,
};
