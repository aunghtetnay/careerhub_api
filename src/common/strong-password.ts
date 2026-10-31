import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength, NotContains } from 'class-validator';
import { MAX } from './field-limits.js';

/**
 * The only rule used to be eight characters, so `password` was accepted.
 *
 * Deliberately three cheap character-class rules rather than a strength
 * meter or a breach-list lookup: those are better, and both are a different
 * piece of work (one needs a scoring library in the browser too, the other
 * needs a network call on the signup path). This closes the gap that
 * mattered — the single most common password in the world passed — without
 * pretending to be more than it is.
 *
 * No maximum-complexity theatre either: no forced punctuation, no forced
 * mixed case beyond one of each, no rotation. Rules people cannot satisfy
 * are rules people work around with `Password1!`.
 *
 * Applied only where a password is *set*. `LoginDto` keeps a bare
 * `@MinLength(8)`: rejecting a weak password at sign-in would lock out
 * everyone who set one before this existed, and would tell an attacker
 * which guesses were shaped like real passwords.
 */
export const IsStrongPassword = () =>
  applyDecorators(
    IsString(),
    MinLength(10, { message: 'Password must be at least 10 characters.' }),
    MaxLength(MAX.password),
    Matches(/[a-z]/, { message: 'Password must contain a lowercase letter.' }),
    Matches(/[A-Z]/, { message: 'Password must contain an uppercase letter.' }),
    Matches(/[0-9]/, { message: 'Password must contain a number.' }),
    // The handful that turn up in every breach dump, so the rules above
    // cannot be satisfied by the obvious thing that satisfies them.
    NotContains('assword', { message: 'Choose a less predictable password.' }),
  );
