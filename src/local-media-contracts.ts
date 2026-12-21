import { Type } from 'typebox';

const strict = { additionalProperties: false };
export const localDatasetProfileResponseSchema = Type.Object({ profile: Type.Object({
  format: Type.Union([Type.Literal('csv'), Type.Literal('tsv')]), rows: Type.Integer({ minimum: 0, maximum: 20_000 }),
  columns: Type.Array(Type.Object({ index: Type.Integer({ minimum: 0, maximum: 99 }), name: Type.String({ minLength: 1, maxLength: 120 }),
    type: Type.Union(['empty', 'number', 'boolean', 'date', 'text', 'mixed'].map(value => Type.Literal(value))),
    present: Type.Integer({ minimum: 0, maximum: 20_000 }), missing: Type.Integer({ minimum: 0, maximum: 20_000 }),
    formulaLike: Type.Integer({ minimum: 0, maximum: 20_000 }), numeric: Type.Optional(Type.Object({
      count: Type.Integer({ minimum: 1, maximum: 20_000 }), min: Type.Number(), max: Type.Number(), mean: Type.Number()
    }, strict)) }, strict), { minItems: 1, maxItems: 100 })
}, strict) }, strict);

export const localVideoFrameStatusSchema = Type.Object({ configured: Type.Boolean() }, strict);
