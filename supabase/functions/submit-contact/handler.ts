// Contact form. Stored for the team to answer from the admin dashboard.
import { type FormSpec, insertOnce } from "../_shared/form.ts";
import { email, oneOf, text } from "../_shared/validate.ts";

import { CONTACT_TOPICS as TOPICS } from "../_shared/options.ts";

const validate = (b: Record<string, unknown>) => ({
  name: text(b, "name", "your name", 120)!,
  email: email(b),
  topic: oneOf(b, "topic", TOPICS, "Choose a topic."),
  message: text(b, "message", "your message", 3000)!,
});

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "contact",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    await insertOnce(db, "contact_messages", d);
    return {};
  },
};
