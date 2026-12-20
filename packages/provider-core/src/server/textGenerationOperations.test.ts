import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { vi, describe } from "vite-plus/test";

import { decodeJsonReply, fromRunner, type Runner } from "./textGenerationOperations.ts";

it.effect("fails unsupported project briefs before executing a provider runner", () =>
  Effect.gen(function* () {
    const run = vi.fn<Runner>();
    const service = fromRunner("UnisolatedProvider", run);
    const failure = yield* service
      .generateProjectBrief({
        projectId: ProjectId.make("brief-project"),
        cwd: "/canonical/project",
        sourceText: "The project contains research software.",
        modelSelection: { instanceId: ProviderInstanceId.make("provider"), model: "model" },
      })
      .pipe(Effect.flip);
    expect(failure.operation).toBe("generateProjectBrief");
    expect(failure.message).toContain("does not support bounded project briefs");
    expect(run).not.toHaveBeenCalled();
  }),
);

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});
