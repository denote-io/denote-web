import { describe, expect, it } from "vitest";
import { parseVtt, toParagraphs } from "./vtt.ts";

const ROLLING = `WEBVTT
Kind: captions
Language: en

00:00:00.160 --> 00:00:02.389 align:start position:0%
 
hello<00:00:00.480><c> and</c><00:00:00.640><c> welcome</c>

00:00:02.389 --> 00:00:02.399 align:start position:0%
hello and welcome
 

00:00:02.399 --> 00:00:04.789 align:start position:0%
hello and welcome
to<00:00:02.560><c> the</c><00:00:02.720><c> mock</c><00:00:03.000><c> show</c>

00:00:04.789 --> 00:00:06.000 align:start position:0%
to the mock show
[Music]
`;

describe("parseVtt", () => {
  it("removes rolling duplicates, tags and noise from auto captions", () => {
    expect(parseVtt(ROLLING)).toEqual([
      { start: 0.16, text: "hello and welcome" },
      { start: 2.399, text: "to the mock show" },
    ]);
  });

  it("parses plain cues with ids, hours, entities and CRLF", () => {
    const source = "WEBVTT\r\n\r\n1\r\n01:00:01.000 --> 01:00:03.000\r\nTom &amp; Jerry\r\nsay &quot;hi&quot;\r\n";
    expect(parseVtt(source)).toEqual([
      { start: 3601, text: "Tom & Jerry" },
      { start: 3601, text: 'say "hi"' },
    ]);
  });

  it("returns nothing for a file without cues", () => {
    expect(parseVtt("WEBVTT\n\nNOTE nothing here\n")).toEqual([]);
  });
});

describe("paragraphs", () => {
  it("groups lines into time windows", () => {
    const segments = [
      { start: 0, text: "a" },
      { start: 20, text: "b" },
      { start: 50, text: "c" },
    ];
    expect(toParagraphs(segments, 45)).toEqual([
      { start: 0, text: "a b" },
      { start: 50, text: "c" },
    ]);
    expect(segments[0]?.text).toBe("a");
  });
});
