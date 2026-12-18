import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const projectRef = 'ndclwicqcklqexsglcdi';
const envPath = path.resolve('.env');
const csvPath = path.resolve(
  'outputs/venkatesh-traders-customer-migration/auth-users-unique-mobile.csv',
);

function loadLocalEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) continue;
    const name = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

function parseCsvLine(line) {
  const result = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      result.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  result.push(value);
  return result;
}

function lastTenDigits(value) {
  return String(value ?? '').replace(/\D/g, '').slice(-10);
}

function randomPassword() {
  // This value exists only in memory for the createUser request. It is never
  // written to disk or printed. The customer will replace it via OTP recovery.
  return `${randomBytes(32).toString('base64url')}Aa1!`;
}

loadLocalEnv(envPath);

const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
if (!url || !url.startsWith(`https://${projectRef}.supabase.co`)) {
  throw new Error(`Set the Supabase URL for project ${projectRef} in .env before running this script.`);
}
if (!serviceKey || serviceKey.startsWith('sb_publishable_')) {
  throw new Error('Add the server-only SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) to local .env. Do not use a publishable key.');
}
if (!fs.existsSync(csvPath)) throw new Error(`Missing migration input CSV: ${csvPath}`);

const [header, ...lines] = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
if (header !== 'source_row,mobile,full_name') throw new Error('Unexpected CSV header.');
const customers = lines.filter(Boolean).map((line) => {
  const [sourceRow, mobile, fullName] = parseCsvLine(line);
  const normalizedMobile = lastTenDigits(mobile);
  if (!/^\d{10}$/.test(normalizedMobile)) throw new Error(`Invalid mobile in source row ${sourceRow}.`);
  return { sourceRow, mobile: normalizedMobile, fullName };
});

const uniquePhones = new Set(customers.map((customer) => customer.mobile));
if (uniquePhones.size !== customers.length) throw new Error('The provisioning CSV contains duplicate mobile numbers.');

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const existingByPhone = new Map();
for (let page = 1; ; page += 1) {
  const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw new Error(`Could not inspect existing Auth users: ${error.message}`);
  for (const user of data.users) {
    const mobile = lastTenDigits(user.phone);
    if (mobile) existingByPhone.set(mobile, user.id);
  }
  if (data.users.length < 1000) break;
}

let created = 0;
let alreadyPresent = 0;
const failures = [];
for (const customer of customers) {
  if (existingByPhone.has(customer.mobile)) {
    alreadyPresent += 1;
    continue;
  }

  const { data, error } = await supabase.auth.admin.createUser({
    phone: `+91${customer.mobile}`,
    password: randomPassword(),
    phone_confirm: true,
    user_metadata: {
      full_name: customer.fullName,
      migration_source_row: customer.sourceRow,
    },
  });

  if (error) {
    failures.push({ sourceRow: customer.sourceRow, mobile: customer.mobile, error: error.message });
    continue;
  }
  existingByPhone.set(customer.mobile, data.user.id);
  created += 1;
}

console.log(`Auth provisioning finished for ${customers.length} unique-mobile customers.`);
console.log(`Created: ${created}; already present: ${alreadyPresent}; failed: ${failures.length}.`);
if (failures.length) {
  console.error('Failed rows (no passwords shown):');
  for (const failure of failures) {
    console.error(`Excel row ${failure.sourceRow}, mobile ${failure.mobile}: ${failure.error}`);
  }
  process.exitCode = 1;
}
