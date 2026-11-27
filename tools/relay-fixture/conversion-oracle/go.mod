module github.com/QuantumNous/new-api/tools/relay-fixture/conversion-oracle

go 1.26

require github.com/QuantumNous/new-api/relaykit v0.0.0

require github.com/QuantumNous/new-api/tokenkit v0.0.0

require (
	github.com/dlclark/regexp2/v2 v2.5.1 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/samber/lo v1.53.0 // indirect
	github.com/tidwall/gjson v1.19.0 // indirect
	github.com/tidwall/match v1.1.1 // indirect
	github.com/tidwall/pretty v1.2.0 // indirect
	github.com/tidwall/sjson v1.2.5 // indirect
	github.com/tiktoken-go/tokenizer v0.8.1 // indirect
	golang.org/x/text v0.35.0 // indirect
)

replace github.com/QuantumNous/new-api/relaykit => ../../../relaykit

replace github.com/QuantumNous/new-api/tokenkit => ../../../tokenkit
