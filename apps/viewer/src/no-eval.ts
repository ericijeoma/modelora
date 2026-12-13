/**
 * The site's Content-Security-Policy forbids eval (vercel.json, `script-src 'self'`). Each page
 * imports this module first, so it is evaluated before any schema exists: zod then validates
 * without compiling code, and never tests whether `new Function` works (a test that is itself a
 * policy violation). PixiJS is set up the same way where it is imported, in render/stage.ts.
 */
import { z } from 'zod';

z.config({ jitless: true });
