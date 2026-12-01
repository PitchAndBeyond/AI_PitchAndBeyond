import { formHandler } from "../_shared/form.ts";
import { spec } from "./handler.ts";
Deno.serve(formHandler(spec));
