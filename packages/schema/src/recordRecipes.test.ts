import { describe, expect, it } from "vitest";

import { problemLikeness, problemWords, sameProblem } from "./recordRecipes";

describe("problem words", () => {
  it("keeps what a problem is and drops where it is", () => {
    expect(
      problemWords(
        'medicationdiary.com docroot: directory listing on + public includes.zip holds "live DB" config at /var/www 2',
      ),
    ).toEqual(["config", "directory", "docroot", "holds", "listing", "public"]);
  });

  it("meets the same problem told long on one site and short on another", () => {
    const long = problemWords(
      "Security headers reach images and CSS only; every PHP page, checkout and login included, is sent without them",
    );
    const short = problemWords("Security headers missing on every PHP page");
    expect(sameProblem(long, short)).toBe(true);
    expect(problemLikeness(long, short)).toBeGreaterThanOrEqual(0.6);
  });

  it("keeps different problems apart, and needs three shared words", () => {
    const headers = problemWords("Security headers missing on every PHP page");
    expect(
      sameProblem(headers, problemWords("Checkout page returns 500 on submit")),
    ).toBe(false);
    expect(
      sameProblem(problemWords("Login slow"), problemWords("Login slow today")),
    ).toBe(false);
    expect(problemLikeness([], headers)).toBe(0);
  });
});
