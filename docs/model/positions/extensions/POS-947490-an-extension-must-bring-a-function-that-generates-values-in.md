---
type: Position
description: "An extension must bring a function that generates values in both descriptors: its ID in the one for the commands, and the code that makes the value in the one for the client."
x-follows-from: [POS-14178]
---

# Scope

Every such function of an extension. The fields for the commands are `generatorFunctions` and, for the ID, `controlMutationDefaults` with `generatorDescriptors`. The one for the client is `mutationDefaultGenerators`

# Presented in

* [Writing an extension](../../../design/subjects/extensions/writing-an-extension.md)
