"""Sol's flow defaults: pause-and-continue detection, and no number questions by default."""
from pathlib import Path

from backend.prompt_manager import PromptManager, checkin_lines
from backend.voice_ai import PAUSE_NO, PAUSE_YES, wants_pause

HERE = Path(__file__).resolve().parents[1]


def test_pause_is_offered_for_leaving_or_a_short_tired_reply():
    for text in ("I'm sleepy.", "I need to go", "Can we stop?", "I'm so tired.", "ugh, I'm exhausted"):
        assert wants_pause(text), text
    # A report about her week is a symptom, not a goodbye
    for text in ("I've been exhausted at work all week and snapping at my kids.", "I had night sweats.", "Tired of hot flashes"):
        assert not wants_pause(text), text


def test_pause_answers():
    assert PAUSE_YES.match("Yes please") and PAUSE_YES.match("sure") and not PAUSE_YES.match("no")
    assert PAUSE_NO.match("No, let's keep going") and PAUSE_NO.match("not yet") and not PAUSE_NO.match("yeah")


def test_defaults_ask_no_numbers_and_lines_have_no_scales():
    bundle = PromptManager(HERE / "prompts", HERE / "config/ai_settings.yaml", hot_reload=False).current()
    flow = bundle.settings.conversation
    assert flow.ask_frequency is False and flow.clarify_questions_max == 1 and flow.offer_pause is True
    lines = checkin_lines(bundle.prompts["checkin_lines"].text)
    spoken = " ".join(line for variants in lines.values() for line in variants).lower()
    assert "zero to ten" not in spoken and "how many times" not in spoken and "hercircle" not in spoken


def test_no_impact_question_when_her_words_already_say_how_much():
    from backend.voice_ai import IMPACT
    for text in ("they really got in the way of my sleep", "mostly mild", "more of a nuisance", "it's been rough"):
        assert IMPACT.search(text), text
    for text in ("I had night sweats.", "Kind of foggy.", "Headaches three days this week."):
        assert not IMPACT.search(text), text


def test_number_questions_are_caught():
    from backend.voice_ai import NUMBER_ASK
    for text in ("When you say “night sweats”, how strong was that, from zero to ten?",
                 "On a scale of 0‑10, how bad was it?", "How would you rate it?", "How many times did it happen?",
                 "Out of 10, how was your sleep?", "From 1-10?"):
        assert NUMBER_ASK.search(text), text
    for text in ("Was it more of a nuisance, or did it really get in the way?", "What else have you noticed?",
                 "Anything else on your mind today?", "Sounds like you’re worn out. Want to stop here and pick this up later?"):
        assert not NUMBER_ASK.search(text), text


def test_anything_else_is_asked_once():
    from backend.voice_ai import ANYTHING_ELSE_ASK
    for text in ("Anything else bothering you today?", "What else have you noticed?", "Was there anything different about today?"):
        assert ANYTHING_ELSE_ASK.search(text), text
    for text in ("Was it more of a nuisance, or did it really get in the way?", "Hey! Good to hear from you. How are you feeling today?"):
        assert not ANYTHING_ELSE_ASK.search(text), text
    bundle = PromptManager(HERE / "prompts", HERE / "config/ai_settings.yaml", hot_reload=False).current()
    assert bundle.settings.conversation.close_after_anything_else is True


def test_stop_now_offers_tomorrow_but_past_events_do_not():
    from backend.voice_ai import STOP_NOW, wants_pause
    for text in ("I'm done", "I'm super busy, sorry", "Let's stop", "I'm falling asleep right now", "Can we pick this up tomorrow?"):
        assert STOP_NOW.search(text) or wants_pause(text), text
    for text in ("I'm feeling so tired I fell asleep in the meeting", "Work has been busy and stressful", "I've been so busy at work this week", "I had a meeting about it"):
        assert not (STOP_NOW.search(text) or wants_pause(text)), text
