import { describe, expect, it } from "vitest";
import {
  parseConfigToml,
  parseOptions,
  positional,
  serializeConfigToml,
} from "./cliOptions";

describe("CLI argument and config parsing", () => {
  it("keeps flags, values, and template validation separate", () => {
    const options = parseOptions([
      "scan",
      "--json",
      "--template",
      "engineering",
      "--days",
      "14",
      "--limit",
      "not-a-number",
      "--yes",
    ]);

    expect(options).toMatchObject({
      json: true,
      template: "engineering",
      days: 14,
      daysSet: true,
      yes: true,
    });
    expect(options.limit).toBeUndefined();
    expect(parseOptions(["--days", "not-a-number"]).days).toBe(7);
  });

  it("extracts positional arguments without consuming valueless flags", () => {
    expect(
      positional([
        "log",
        "shipped",
        "a",
        "thing",
        "--note",
        "useful",
        "--json",
      ]),
    ).toEqual(["log", "shipped", "a", "thing"]);
    expect(positional(["hooks", "--global", "uninstall"])).toEqual([
      "hooks",
      "uninstall",
    ]);
    expect(positional(["log", "--quiet", "shipped", "X"])).toEqual([
      "log",
      "shipped",
      "X",
    ]);
  });

  it("round-trips supported config values and ignores invalid templates/visibility", () => {
    const config = parseConfigToml(
      'defaultVisibility = "public"\ndefaultTemplate = "engineering"\neditor = "code --wait"\nunknown = "ignored"\n',
    );

    expect(config).toEqual({
      defaultVisibility: "public",
      defaultTemplate: "engineering",
      editor: "code --wait",
    });
    expect(
      parseConfigToml('defaultVisibility = "secret"\ndefaultTemplate = "nope"'),
    ).toEqual({});
    expect(serializeConfigToml({ ...config, editor: 'say "hello"' })).toContain(
      'editor = "say \\"hello\\""',
    );
  });

  it("reads commitVisibility as private or public only", () => {
    expect(parseConfigToml('commitVisibility = "public"')).toEqual({
      commitVisibility: "public",
    });
    expect(parseConfigToml('commitVisibility = "link"')).toEqual({});
  });

  it("never includes the fallback token in display serialization", () => {
    const config = {
      editor: "code",
      token: "bp_secret-token",
    };

    expect(serializeConfigToml(config)).toBe('editor = "code"\n');
    expect(serializeConfigToml(config)).not.toContain(config.token);
    expect(serializeConfigToml(config, { includeToken: true })).toContain(
      'token = "bp_secret-token"',
    );
  });
});
