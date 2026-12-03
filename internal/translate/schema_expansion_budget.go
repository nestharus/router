package translate

type schemaExpansionBudget struct {
	units       int
	bytes       int
	retainedRef bool
}

func newSchemaExpansionBudget() schemaExpansionBudget {
	return schemaExpansionBudget{units: 16384, bytes: 1048576}
}

func (b *schemaExpansionBudget) consume(node any, depth int) bool {
	b.units--
	b.bytes -= 16
	switch value := node.(type) {
	case map[string]any:
		for key := range value {
			b.bytes -= len(key)
		}
		if len(value) > b.units {
			return false
		}
	case []any:
		if len(value) > b.units {
			return false
		}
	case string:
		b.bytes -= len(value)
	}
	return depth <= 128 && b.units >= 0 && b.bytes >= 0
}
