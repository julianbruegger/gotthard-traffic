import type { APIRoute } from 'astro';
import calendar from '../data/school-holidays.json';

// Make the complete derived calendar available with its attribution and licence.
export const GET: APIRoute = () => new Response(JSON.stringify(calendar), {
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
});
