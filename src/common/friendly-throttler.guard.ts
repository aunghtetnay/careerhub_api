import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerException } from '@nestjs/throttler';

/**
 * Says what happened in words a person can act on.
 *
 * `ThrottlerGuard`'s default message is the literal string
 * `"ThrottlerException: Too Many Requests"`, and since every client here
 * renders `body.message` verbatim, that is what a user saw under the login
 * form after mistyping their password a few times — a class name, an error
 * type and no indication that waiting would fix it. Several testers read it
 * as the application breaking.
 *
 * Overriding the message rather than special-casing 429 in the frontend:
 * there are three clients reading these errors, and the API is the one
 * place that knows how long the window actually is.
 */
@Injectable()
export class FriendlyThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(
    _context: unknown,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    // `timeToBlockExpire` is seconds. Rounded up to whole minutes above a
    // minute, because "try again in 237 seconds" is not how anyone waits.
    const seconds = detail.timeToBlockExpire;
    const wait =
      seconds <= 60
        ? 'a minute'
        : `${Math.ceil(seconds / 60)} minutes`;

    throw new ThrottlerException(`Too many attempts. Try again in ${wait}.`);
  }
}
