/**
 * A reply function for the fake model that answers every request in the form asked for, the way a
 * well-behaved provider would. It reads the request as the engines write it: the last message is
 * JSON, `{ subjects, headlines }` for the interpreter and a list of scenes for the narrator.
 */
import { HeadlineInputSchema, SubjectInputSchema } from '@modelora/contracts';
import type { HeadlineInput, HeadlineRecord, SubjectInput } from '@modelora/contracts';
import { z } from 'zod';

import type { FakeReply } from './fake.ts';

const InterpretingAsk = z.object({ subjects: z.array(SubjectInputSchema), headlines: z.array(HeadlineInputSchema) });
const NarratingAsk = z.array(z.looseObject({ sceneKey: z.string(), speakers: z.array(z.looseObject({ speakerId: z.string(), name: z.string() })).min(1) }));

export type CannedScript = {
  /** What the model makes of the headlines it is sent. Without it, nothing is about anyone. */
  records?: (headlines: HeadlineInput[], subjects: SubjectInput[]) => HeadlineRecord[];
  /** The words every narrated line carries. */
  line?: string;
};

/** A model that answers every request in the form asked for, always the same way. */
export function cannedReply(script: CannedScript = {}): FakeReply {
  return ({ task, messages }) => {
    const asked: unknown = JSON.parse(messages.at(-1)?.content ?? 'null');
    switch (task) {
      case 'interpreting': {
        const { headlines, subjects } = InterpretingAsk.parse(asked);
        return { records: script.records?.(headlines, subjects) ?? [] };
      }
      case 'narrating':
        return {
          scenes: NarratingAsk.parse(asked).map((scene) => {
            const [first, second = first] = scene.speakers;
            return {
              sceneKey: scene.sceneKey,
              lines: [first, second].flatMap((speaker) => (speaker === undefined ? [] : [{ speakerId: speaker.speakerId, text: script.line ?? 'Well, here we are again.' }])),
            };
          }),
        };
      case 'episode':
        return {
          title: 'A day like any other',
          summary: 'The village woke early. Work was done in every yard. Some met and some kept apart. The square was never quite empty. By night the lamps were lit.',
          cliffhanger: 'What tomorrow asks of them, nobody yet knows.',
        };
    }
  };
}
