import unittest

from tools.evaluate_person import match


class MatchingTests(unittest.TestCase):
    def test_duplicate_and_false_positives(self):
        box=(0,0,.3,.6)
        pred=[(*box,.97),(*box,.9),(.7,.7,.9,.9,.5)]
        self.assertEqual(match(pred,[box,(.4,.3,.5,.6)]),(1,2,1))
        self.assertEqual(match(pred,[]),(0,3,0))
        self.assertEqual(match([], [box]),(0,0,1))

    def test_boundary_and_sorting(self):
        # The highest-scoring box can only match the left reference.
        left, right=(0,0,.5,1),(.5,0,1,1)
        self.assertEqual(match([(0,0,1,1,.5), (*left,.9)], [left,right]), (2,0,0))
        self.assertEqual(match([(0,0,.24,1,.8)], [left]),(0,1,1))
