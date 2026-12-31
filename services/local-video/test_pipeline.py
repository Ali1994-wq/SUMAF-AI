import json, unittest
from server import replace_tokens

class PipelineTests(unittest.TestCase):
    def test_nested_placeholder_replacement(self):
        value={"1":{"inputs":{"text":"{{PROMPT}}","seed":"{{SEED}}","image":"{{REFERENCE_IMAGE}}"}}}
        result=replace_tokens(value,{"PROMPT":"A rainy street","SEED":"42","REFERENCE_IMAGE":"ref.png"})
        self.assertEqual(result["1"]["inputs"],{"text":"A rainy street","seed":"42","image":"ref.png"})
    def test_unknown_placeholder_is_preserved(self):
        self.assertEqual(replace_tokens("{{UNKNOWN}}",{}),"{{UNKNOWN}}")

if __name__=="__main__": unittest.main()
