# test_agent_demo.py
# Intentionally broken Python file for PR Fix Agent Milestone 1 demo.
import os
import sys

def   calculate(x,y):
    unused_var = 42
    result=x+y
    return result

class badlyNamedClass:
    def __init__(self,name,value):
        self.name=name
        self.value=value

    def display( self ):
        print(self.name,self.value)
        return None

x=calculate(1,2)
print(x)
