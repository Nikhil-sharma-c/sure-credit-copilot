import { Router } from 'express';
import { asyncHandler } from '../lib/http.js';
import { requireAuth } from '../middleware/auth.js';
import { loadOwnedProfile } from '../lib/access.js';
import { toProfileJSON } from '../models/CreditProfile.js';
import { listProfilesForUser } from '../lib/profiles.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ profiles: await listProfilesForUser(req.user.id) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const profile = await loadOwnedProfile(req, req.params.id);
    res.json({ profile: toProfileJSON(profile) });
  }),
);

export default router;
