import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { connectDB, disconnectDB } from './db.js';
import { User } from './models/User.js';
import { encryptPii, maskPan } from './lib/crypto.js';
import { DEMO_USERS, SAMPLE_PROFILES } from './data/sampleProfiles.js';
import { replaceSampleProfiles } from './lib/profiles.js';

/**
 * Seed the demo identities (scenario users + one admin) into MongoDB Atlas.
 * Safe to run more than once: users are updated in place and sample scenarios refreshed.
 */
export async function seedDemoData({ log = true } = {}) {
  const passwordHash = await bcrypt.hash(config.seedPassword, 12);
  const results = [];

  for (const demo of DEMO_USERS) {
    const fields = {
      fullName: demo.fullName,
      email: demo.email,
      passwordHash,
      dob: new Date(`${demo.dob}T00:00:00Z`),
      mobile: demo.mobile,
      panEncrypted: encryptPii(demo.pan),
      panMasked: maskPan(demo.pan),
      addressLine1: demo.addressLine1,
      addressLine2: demo.addressLine2,
      addressLine3: demo.addressLine3,
      role: demo.role,
      active: true,
      isDemo: true,
    };
    const user = await User.findOneAndUpdate(
      { email: demo.email },
      { $set: fields, $setOnInsert: { lastLoginAt: null } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await replaceSampleProfiles(user._id);
    results.push({ email: demo.email, role: demo.role, profiles: SAMPLE_PROFILES.length });
  }

  if (log) {
    console.log(`Seeded ${results.length} demo users into ${config.mongoUri.replace(/\/\/[^@]+@/, '//***@').split('?')[0]}`);
    for (const row of results) console.log(`  - ${row.email} (${row.role}) with ${row.profiles} sample scenarios`);
    console.log(`Demo password: ${config.seedPassword}`);
  }
  return results;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  try {
    await connectDB(config.mongoUri);
    await seedDemoData();
    await disconnectDB();
    process.exit(0);
  } catch (error) {
    console.error('Seed failed:', error.message);
    await disconnectDB();
    process.exit(1);
  }
}
