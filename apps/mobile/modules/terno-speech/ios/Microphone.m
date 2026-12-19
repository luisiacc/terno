#import "Microphone.h"

static NSError *refused(NSString *reason)
{
  return [NSError errorWithDomain:@"TernoMicrophone" code:1 userInfo:@{NSLocalizedDescriptionKey : reason}];
}

/** one step of the clean-up: a step AVFAudio refuses doesn't keep the next from running */
static void attempt(void (^step)(void))
{
  @try {
    step();
  } @catch (NSException *exception) {
    NSLog(@"TernoMicrophone: %@", exception.name);
  }
}

@implementation TernoMicrophone

+ (BOOL)startEngine:(AVAudioEngine *)engine hearing:(AVAudioNodeTapBlock)hear error:(NSError **)error
{
  NSError *failure = nil;
  @try {
    AVAudioInputNode *input = engine.inputNode;
    AVAudioFormat *format = [input outputFormatForBus:0];
    if (format.sampleRate > 0 && format.channelCount > 0) {
      [input installTapOnBus:0 bufferSize:1024 format:format block:hear];
      [engine prepare];
      if ([engine startAndReturnError:&failure]) {
        return YES;
      }
    } else {
      failure = refused(@"there's no microphone to listen with");
    }
  } @catch (NSException *exception) {
    failure = refused(exception.reason ?: exception.name);
  }
  [self stopEngine:engine];
  if (error) {
    *error = failure ?: refused(@"unknown error");
  }
  return NO;
}

+ (void)stopEngine:(AVAudioEngine *)engine
{
  attempt(^{ [engine stop]; });
  attempt(^{ [engine.inputNode removeTapOnBus:0]; });
  attempt(^{ [engine reset]; });
}

@end
