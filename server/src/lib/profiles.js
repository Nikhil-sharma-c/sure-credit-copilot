import { CreditProfile, toProfileJSON } from '../models/CreditProfile.js';
import { SAMPLE_PROFILES, SAMPLE_PROFILE_SLUGS } from '../data/sampleProfiles.js';

const orderOf = (slug) => {
  const index = SAMPLE_PROFILE_SLUGS.indexOf(slug);
  return index === -1 ? 99 : index;
};

/** Every user owns their own copies of the three demo scenarios. */
export const listProfilesForUser = async (userId) => {
  const docs = await CreditProfile.find({ userId });
  return docs.map(toProfileJSON).sort((a, b) => orderOf(a.slug) - orderOf(b.slug));
};

export const createSampleProfilesForUser = async (userId) => {
  await CreditProfile.insertMany(SAMPLE_PROFILES.map((profile) => ({ ...profile, userId })));
};

/** Idempotent seed: refresh the sample scenarios for a demo user. */
export const replaceSampleProfiles = async (userId) => {
  for (const profile of SAMPLE_PROFILES) {
    await CreditProfile.updateOne(
      { userId, slug: profile.slug },
      { $set: { ...profile, userId } },
      { upsert: true },
    );
  }
  await CreditProfile.deleteMany({ userId, slug: { $nin: SAMPLE_PROFILES.map((p) => p.slug) } });
};
