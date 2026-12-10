import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

export function authorizeOutreach(request: NextRequest): NextResponse | null {
  const expected = process.env.OUTREACH_ADMIN_TOKEN;
  if (!expected || expected.length < 32) {
    return NextResponse.json({ error: 'Outreach is locked. Configure an OUTREACH_ADMIN_TOKEN of at least 32 characters on the server.' }, { status: 503 });
  }

  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  const valid = expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
  return valid ? null : NextResponse.json({ error: 'Outreach access token is missing or incorrect.' }, { status: 401 });
}
