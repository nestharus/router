package translate

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"weave-os/router/internal/router"
)

func TestTranslationPreservesDeveloperMessage(t *testing.T) {
	for _, rewrite := range []func(*RequestEnvelope){
		func(e *RequestEnvelope) { e.RewriteForHandover("summary") },
		func(e *RequestEnvelope) { e.TrimLastNMessages(1) },
	} {
		e, err := ParseOpenAI([]byte(`{"messages":[{"role":"developer","content":"Answer concisely"},{"role":"user","content":"first"},{"role":"assistant","content":"reply"},{"role":"user","content":"second"}]}`))
		require.NoError(t, err)
		rewrite(e)
		require.Equal(t, "developer", gjson.GetBytes(e.body, "messages.0.role").String())
	}
}

func TestCachePolicyPreservesLargeInteger(t *testing.T) {
	out, err := applyAnthropicCachePolicy([]byte(`{"system":[{"type":"text","text":"hello"}],"messages":[{"role":"assistant","content":[{"type":"tool_use","id":"a","name":"lookup","input":{"id":9007199254740993}}]}]}`), true)
	require.NoError(t, err)
	require.Equal(t, "9007199254740993", gjson.GetBytes(out, "messages.0.content.0.input.id").Raw)
}

func TestGeminiFunctionCallPreservesLargeInteger(t *testing.T) {
	part := geminiFunctionCallPart("call", "lookup", `{"id":9007199254740993}`)
	out, err := json.Marshal(part)
	require.NoError(t, err)
	require.Equal(t, "9007199254740993", gjson.GetBytes(out, "functionCall.args.id").Raw)
}

func TestOpenAIFromAnthropicRetainsReasoningLevel(t *testing.T) {
	e, err := ParseAnthropic([]byte(`{"model":"claude-sonnet-4-6","messages":[{"role":"user","content":"hello"}],"output_config":{"effort":"high"}}`))
	require.NoError(t, err)
	prep, err := e.PrepareOpenAI(http.Header{}, EmitOptions{TargetModel: "o3", Capabilities: router.NewSpecWithReasoning(router.ReasoningCapabilities{Levels: []string{"low", "medium", "high"}}, router.CapReasoning)})
	require.NoError(t, err)
	require.Equal(t, "high", gjson.GetBytes(prep.Body, "reasoning_effort").String())
}

func TestAnthropicSchemaKeepsNamedPatternProperty(t *testing.T) {
	schema := map[string]any{
		"type":       "object",
		"properties": map[string]any{"pattern": map[string]any{"type": "string", "pattern": "[a-z]+"}},
	}
	got := sanitizeAnthropicInputSchema(schema).(map[string]any)
	prop := got["properties"].(map[string]any)["pattern"].(map[string]any)
	require.Equal(t, "string", prop["type"])
	require.NotContains(t, prop, "pattern")
}

func TestOpenAIStreamFooterKeepsOtherChoicesAndUsageOnce(t *testing.T) {
	rec := httptest.NewRecorder()
	w := NewOpenAIRoutingFooterWriter(rec, "footer")
	w.Header().Set("Content-Type", "text/event-stream")
	w.WriteHeader(http.StatusOK)
	_, err := w.Write([]byte(`data: {"id":"test","model":"model","choices":[{"index":0,"delta":{"content":"first"},"finish_reason":"stop"},{"index":1,"delta":{"content":"second"},"finish_reason":"stop"}],"usage":{"completion_tokens":2}}` + "\n\n"))
	require.NoError(t, err)
	require.Equal(t, 1, strings.Count(rec.Body.String(), `"index":1`))
	require.Equal(t, 1, strings.Count(rec.Body.String(), `"completion_tokens":2`))
}

func TestAnthropicStreamTerminatesOnce(t *testing.T) {
	rec := httptest.NewRecorder()
	w := NewAnthropicSSETranslator(rec, "model", nil)
	require.NoError(t, w.Prelude(true))
	_, err := w.Write([]byte(`data: {"id":"test","choices":[{"delta":{"content":"hello"},"finish_reason":"stop"}]}` + "\n\ndata: [DONE]\n\ndata: [DONE]\n\n"))
	require.NoError(t, err)
	require.NoError(t, w.Finalize())
	require.Equal(t, 1, strings.Count(rec.Body.String(), "event: message_delta"))
	require.Equal(t, 1, strings.Count(rec.Body.String(), "event: message_stop"))
}

func TestRecursiveSchemaRetainsItsDefinition(t *testing.T) {
	root := map[string]any{
		"$defs": map[string]any{"Tree": map[string]any{"type": "object", "properties": map[string]any{"child": map[string]any{"$ref": "#/$defs/Tree"}}}},
		"type":  "object", "properties": map[string]any{"tree": map[string]any{"$ref": "#/$defs/Tree"}},
	}
	resolved := inlineSchemaDefs(root).(map[string]any)
	require.Contains(t, resolved["$defs"], "Tree")
}

func TestSchemaExpansionBudgetCountsNodesAndData(t *testing.T) {
	budget := schemaExpansionBudget{units: 3, bytes: 100}
	require.True(t, budget.consume("one", 0))
	require.True(t, budget.consume("two", 1))
	require.True(t, budget.consume("three", 2))
	require.False(t, budget.consume("four", 3))
}

func TestResponsesParallelToolsCloseBeforeNextBlock(t *testing.T) {
	rec := httptest.NewRecorder()
	w := NewResponsesToAnthropicWriter(rec, "model", nil)
	require.NoError(t, w.Prelude(true))
	frames := []string{
		`{"type":"response.output_item.added","output_index":0,"item":{"type":"function_call","call_id":"first","name":"lookup"}}`,
		`{"type":"response.output_item.added","output_index":1,"item":{"type":"function_call","call_id":"second","name":"search"}}`,
		`{"type":"response.output_item.done","output_index":1,"item":{"type":"function_call","call_id":"second","name":"search","arguments":"{}"}}`,
		`{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","call_id":"first","name":"lookup","arguments":"{}"}}`,
		`{"type":"response.completed","response":{"status":"completed","output":[{"type":"function_call","call_id":"first","name":"lookup","arguments":"{}"},{"type":"function_call","call_id":"second","name":"search","arguments":"{}"}]}}`,
	}
	for _, frame := range frames {
		_, err := w.Write([]byte("data: " + frame + "\n\n"))
		require.NoError(t, err)
	}
	require.NoError(t, w.Finalize())
	body := rec.Body.String()
	firstStop := strings.Index(body, `"type":"content_block_stop","index":0`)
	secondStart := strings.Index(body, `"type":"content_block_start","index":1`)
	require.GreaterOrEqual(t, firstStop, 0)
	require.Greater(t, secondStart, firstStop)
}
