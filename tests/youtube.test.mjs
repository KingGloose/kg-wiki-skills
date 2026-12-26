import assert from "node:assert/strict";
import test from "node:test";
import { cleanVtt, main } from "../kg-ingest/references/youtube/ingest-video.mjs";
import { captureConsole } from "./helpers.mjs";

test("youtube: cleanVtt 清除时间标签、滚动重复与格式头", () => {
  const vtt = `WEBVTT
Kind: captions
Language: en

1
00:00:00.000 --> 00:00:02.000
<00:00:00.000><c>Hello</c> world

2
00:00:02.000 --> 00:00:04.000
Hello world

00:00:04.000 --> 00:00:06.000
<c>Second</c> line
Second line now

NOTE this is a comment
`;
  const cleaned = cleanVtt(vtt);
  assert.equal(cleaned.includes("-->"), false);
  assert.equal(cleaned.includes("<c>"), false);
  assert.equal(cleaned.includes("00:00:00.000"), false);
  assert.equal(cleaned.includes("WEBVTT"), false);
  const lines = cleaned.split("\n");
  assert.equal(lines[0], "Hello world");
  assert.equal(lines.includes("Hello world") && lines.filter((line) => line === "Hello world").length, 1);
  assert.ok(cleaned.includes("Second line now"));
  assert.equal(cleaned.includes("Second line\nSecond line now"), false);
});

test("youtube: 无字幕时清晰退出，绝不尝试下载音频或转写", () => {
  const calls = [];
  const fakeRun = (binary, args) => {
    calls.push([binary, args]);
    if (args.includes("--dump-json")) {
      const info = {
        id: "abcdefghijk",
        title: "无字幕视频",
        channel: "测试频道",
        duration: 30,
        upload_date: "20260101",
        webpage_url: "https://www.youtube.com/watch?v=abcdefghijk",
        description: "简介",
      };
      return { code: 0, stdout: `${JSON.stringify(info)}\n`, stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  const { result, errors } = captureConsole(() =>
    main(["https://www.youtube.com/watch?v=abcdefghijk", "--stdout"], fakeRun));
  assert.equal(result, 3);
  const errorText = errors.join("\n");
  assert.ok(errorText.includes("没有可用字幕"));
  assert.ok(errorText.includes("不下载音频"));
  const flatArgs = calls.flatMap(([, args]) => args);
  assert.equal(flatArgs.includes("-x"), false);
  assert.equal(flatArgs.includes("--audio-format"), false);
  assert.equal(flatArgs.includes("--extract-audio"), false);
  assert.equal(calls.some(([binary]) => binary.includes("kg-py") || binary.includes("to-text.py")), false);
  assert.ok(calls.every(([binary]) => binary === "yt-dlp"));
  assert.ok(calls.every(([, args]) => args.includes("--skip-download")));
});

test("youtube: 已删除 --asr/--model 参数", () => {
  assert.throws(() => main(["https://www.youtube.com/watch?v=abcdefghijk", "--asr"], () => ({ code: 1, stdout: "", stderr: "" })), /不支持的参数/);
  assert.throws(() => main(["https://www.youtube.com/watch?v=abcdefghijk", "--model", "large"], () => ({ code: 1, stdout: "", stderr: "" })), /不支持的参数/);
});
