import { HttpErrorResponse } from '@angular/common/http';

// Only an explicit rejection from the auth server (401/403) proves the session is gone.
// Network failures (status 0), timeouts and 5xx responses leave the session untouched so
// the user is not logged out simply because the device was offline or asleep.
export function isAuthRejection(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 401 || error.status === 403)
  );
}
