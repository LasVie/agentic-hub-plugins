import assert from 'node:assert/strict';
import test from 'node:test';
import {mergeConversation, shouldFollow} from '../gaussian-splatting-studio/assets/conversation.mjs';
import {coverageSectors} from '../gaussian-splatting-studio/assets/scene-context.mjs';

test('recent and earlier conversation pages are ordered without rewriting equal-looking distinct events', () => {
  const note = sequence => ({sequence, type: 'view', text: '同一条文字'});
  const merge = mergeConversation([note(32), note(40)], [note(4), note(32), note(60)]);
  assert.deepEqual(merge.map(entry => entry.sequence), [4, 32, 40, 60]);
});

test('question transitions replace their old status and publish one answered event with original text', () => {
  const question = {type:'question', id:'answer-key:question', answerId:'answer-key', question:'如何定位？'};
  const pending = {...question, sequence:45, status:'pending'};
  const failed = {...question, sequence:47, status:'failed'};
  assert.deepEqual(mergeConversation([pending], [failed]), [failed]);
  const answer = {sequence:48, id:'answer-key', type:'answer', question: question.question};
  assert.deepEqual(mergeConversation([pending, failed], [answer]), [answer]);
});

test('the follow threshold distinguishes reading earlier evidence from following the end of the transcript', () => {
  assert.equal(shouldFollow({scrollHeight:1200, scrollTop:870, clientHeight:300}), true);
  assert.equal(shouldFollow({scrollHeight:1200, scrollTop:850, clientHeight:300}), false);
  assert.equal(shouldFollow({scrollHeight:190, scrollTop:0, clientHeight:300}), true);
});

test('viewpoint coverage bins only genuine finite camera bearings and handles the zero meridian', () => {
  const cameras = [{azimuth:0},{azimuth:30},{azimuth:359},{azimuth:-1},{azimuth:NaN},{id:'missing'}];
  assert.deepEqual(coverageSectors(cameras), [1,1,0,0,0,0,0,0,0,0,0,2]);
});
