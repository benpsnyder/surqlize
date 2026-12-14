import { table, t } from "surqlize";

export default [
  table("reading", { "active": t.bool(), "at_time": t.date(), "city": t.string(), "description": t.option(t.string()), "points": t.int(), "value_bytes": t.option(t.bytes()), "value_decimal": t.option(t.decimal()), "value_duration": t.option(t.duration()), "value_float": t.option(t.float()), "value_number": t.option(t.number()), "value_uuid": t.option(t.uuid()) }).permissions("NONE"),
];
